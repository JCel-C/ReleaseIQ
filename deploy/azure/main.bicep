// ReleaseIQ on Azure: one Linux VM running the same Docker image as the desktop deployment, behind the
// existing Cloudflare tunnel (no inbound ports). See docs/AZURE.md.
//
//   az group create -n rg-releaseiq-prod -l southafricanorth
//   az deployment group create -g rg-releaseiq-prod -f deploy/azure/main.bicep \
//     -p sshPublicKey="$(cat ~/.ssh/releaseiq.pub)" operatorPrincipalId="$(az ad signed-in-user show --query id -o tsv)"
//
// Creates: network (no inbound rules), VM + data disk, Key Vault for the app's settings, storage for
// off-machine backups (geo-redundant within South Africa), Azure Backup of the VM, and the identity
// GitHub Actions deploys with (OIDC: no stored password).

targetScope = 'resourceGroup'

@description('Azure region. South Africa North (Johannesburg) keeps customer data in South Africa.')
param location string = 'southafricanorth'

@description('Short name used in every resource name, e.g. riq-prod.')
@minLength(3)
@maxLength(12)
param name string = 'riq-prod'

@description('VM size. Check availability with: az vm list-skus -l southafricanorth --size Standard_B2 -o table')
param vmSize string = 'Standard_B2s'

@description('Size of the data disk (database, backups, settings) in GB.')
@minValue(16)
param dataDiskGb int = 32

@description('Admin user on the VM (SSH is closed unless sshSourceAddress is set; use az vm run-command or the serial console).')
param adminUsername string = 'riqadmin'

@description('SSH public key for the admin user.')
@secure()
param sshPublicKey string

@description('Optional: one public IP address (e.g. 203.0.113.10) allowed to SSH in. Empty = SSH closed.')
param sshSourceAddress string = ''

@description('Object id of the person who runs ReleaseIQ (az ad signed-in-user show --query id -o tsv): may set settings in Key Vault and upload backups.')
param operatorPrincipalId string

@description('GitHub repository that deploys (owner/name, exact case).')
param githubRepository string = 'JCel-C/ReleaseIQ'

@description('Optional: the repository part of the GitHub sign-in subject when the repository uses ID-based subjects, e.g. JCel-C@336959286/ReleaseIQ@1476587461 (copy it from the AADSTS700213 error). Empty = githubRepository.')
param githubSubjectRepository string = ''

@description('GitHub environment the deploy job runs in. Only jobs in this environment can sign in to Azure.')
param githubEnvironment string = 'production'

@description('Git ref the VM fetches its scripts from on first boot.')
param bootstrapRef string = 'main'

@description('Container image (tag chosen at deploy time).')
param imageRepository string = 'ghcr.io/jcel-c/releaseiq'

@description('Also snapshot the whole VM daily with Azure Backup (30 days, plus 14 days soft delete). Off by default: the app\'s own encrypted backups already go off the machine, and this would keep deleted customers\' data longer than the legal pages promise (40 days). Turn on only after updating them.')
param enableVmBackup bool = false

param tags object = { app: 'releaseiq', environment: githubEnvironment }

var suffix = uniqueString(resourceGroup().id, name)
var vmName = 'vm-${name}'
var kvName = take('kv-${replace(name, '-', '')}-${suffix}', 24)
var storageName = take('st${replace(name, '-', '')}${suffix}', 24)
var backupContainer = 'backups'

// Built-in role definition ids
var roles = {
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  keyVaultSecretsOfficer: 'b86a8fe4-44ce-4948-aee5-eccb2c155cd7'
  storageBlobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  virtualMachineContributor: '9980e02c-c2be-4d73-94e8-173b1dc7cf3c'
}

// ---------------------------------------------------------------- network: outbound only
resource nsg 'Microsoft.Network/networkSecurityGroups@2024-05-01' = {
  name: 'nsg-${name}'
  location: location
  tags: tags
  properties: {
    // Azure's default rules already deny inbound traffic from the internet. The app is reached through the
    // Cloudflare tunnel, which the VM opens outbound.
    securityRules: empty(sshSourceAddress) ? [] : [
      {
        name: 'ssh-from-operator'
        properties: {
          priority: 100
          direction: 'Inbound'
          access: 'Allow'
          protocol: 'Tcp'
          sourceAddressPrefix: sshSourceAddress
          sourcePortRange: '*'
          destinationAddressPrefix: '*'
          destinationPortRange: '22'
        }
      }
    ]
  }
}

resource vnet 'Microsoft.Network/virtualNetworks@2024-05-01' = {
  name: 'vnet-${name}'
  location: location
  tags: tags
  properties: {
    addressSpace: { addressPrefixes: ['10.40.0.0/24'] }
    subnets: [
      {
        name: 'app'
        properties: {
          addressPrefix: '10.40.0.0/26'
          networkSecurityGroup: { id: nsg.id }
        }
      }
    ]
  }
}

// A public IP gives the VM outbound internet (GitHub, the container registry, Cloudflare). The network
// security group above blocks everything inbound.
resource pip 'Microsoft.Network/publicIPAddresses@2024-05-01' = {
  name: 'pip-${name}'
  location: location
  tags: tags
  sku: { name: 'Standard' }
  properties: { publicIPAllocationMethod: 'Static' }
}

resource nic 'Microsoft.Network/networkInterfaces@2024-05-01' = {
  name: 'nic-${name}'
  location: location
  tags: tags
  properties: {
    ipConfigurations: [
      {
        name: 'primary'
        properties: {
          subnet: { id: vnet.properties.subnets[0].id }
          privateIPAllocationMethod: 'Dynamic'
          publicIPAddress: { id: pip.id }
        }
      }
    ]
  }
}

// ---------------------------------------------------------------- settings and backups
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: kvName
  location: location
  tags: tags
  properties: {
    tenantId: subscription().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
  }
}

resource storage 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: storageName
  location: location
  tags: tags
  kind: 'StorageV2'
  sku: { name: 'Standard_GRS' } // copies to South Africa West, so backups stay in South Africa
  properties: {
    minimumTlsVersion: 'TLS1_2'
    supportsHttpsTrafficOnly: true
    allowBlobPublicAccess: false
    allowSharedKeyAccess: false // sign-in with Entra ID only
    accessTier: 'Cool'
  }
}

resource blobService 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    // Short recovery window: the legal pages promise backup copies are gone within 40 days (30 + 7 + margin)
    deleteRetentionPolicy: { enabled: true, days: 7 }
    containerDeleteRetentionPolicy: { enabled: true, days: 7 }
  }
}

resource backupsContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = {
  parent: blobService
  name: backupContainer
  properties: { publicAccess: 'None' }
}

resource lifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-05-01' = {
  parent: storage
  name: 'default'
  properties: {
    policy: {
      rules: [
        {
          name: 'expire-old-backups'
          enabled: true
          type: 'Lifecycle'
          definition: {
            filters: { blobTypes: ['blockBlob'], prefixMatch: ['${backupContainer}/'] }
            actions: { baseBlob: { delete: { daysAfterModificationGreaterThan: 30 } } }
          }
        }
      ]
    }
  }
}

// ---------------------------------------------------------------- the VM
var bootstrap = replace(replace(replace(replace(replace(replace(loadTextContent('cloud-init.sh'),
  '__KEY_VAULT__', kvName),
  '__STORAGE_ACCOUNT__', storageName),
  '__BACKUP_CONTAINER__', backupContainer),
  '__IMAGE_REPOSITORY__', imageRepository),
  '__RAW_BASE__', 'https://raw.githubusercontent.com/${githubRepository}'),
  '__BOOTSTRAP_REF__', bootstrapRef)

resource vm 'Microsoft.Compute/virtualMachines@2024-07-01' = {
  name: vmName
  location: location
  tags: tags
  identity: { type: 'SystemAssigned' }
  properties: {
    hardwareProfile: { vmSize: vmSize }
    securityProfile: {
      securityType: 'TrustedLaunch'
      uefiSettings: { secureBootEnabled: true, vTpmEnabled: true }
    }
    osProfile: {
      computerName: vmName
      adminUsername: adminUsername
      customData: base64(bootstrap)
      linuxConfiguration: {
        disablePasswordAuthentication: true
        ssh: { publicKeys: [{ path: '/home/${adminUsername}/.ssh/authorized_keys', keyData: sshPublicKey }] }
      }
    }
    storageProfile: {
      imageReference: { publisher: 'Canonical', offer: 'ubuntu-24_04-lts', sku: 'server', version: 'latest' }
      osDisk: {
        name: 'osdisk-${name}'
        createOption: 'FromImage'
        diskSizeGB: 30
        managedDisk: { storageAccountType: 'Premium_LRS' }
        deleteOption: 'Delete'
      }
      dataDisks: [
        {
          name: 'datadisk-${name}'
          lun: 0
          createOption: 'Empty'
          diskSizeGB: dataDiskGb
          managedDisk: { storageAccountType: 'Premium_LRS' }
          deleteOption: 'Detach' // the data outlives the VM
        }
      ]
    }
    networkProfile: { networkInterfaces: [{ id: nic.id }] }
    diagnosticsProfile: { bootDiagnostics: { enabled: true } } // serial console
  }
}

// ---------------------------------------------------------------- access
// The VM reads its settings and writes backups with its own identity (no keys on disk).
resource vmReadsSettings 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, vm.id, roles.keyVaultSecretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: vm.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource vmWritesBackups 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: backupsContainer
  name: guid(backupsContainer.id, vm.id, roles.storageBlobDataContributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataContributor)
    principalId: vm.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// The operator sets settings and uploads the backup to move in.
resource operatorSetsSettings 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, operatorPrincipalId, roles.keyVaultSecretsOfficer)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsOfficer)
    principalId: operatorPrincipalId
  }
}

resource operatorUploadsBackups 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: backupsContainer
  name: guid(backupsContainer.id, operatorPrincipalId, roles.storageBlobDataContributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.storageBlobDataContributor)
    principalId: operatorPrincipalId
  }
}

// GitHub Actions: may run commands on this VM only, and only from the protected environment.
resource deployer 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: 'id-${name}-deploy'
  location: location
  tags: tags
}

resource deployerFromGitHub 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = {
  parent: deployer
  name: 'github-${githubEnvironment}'
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: 'repo:${empty(githubSubjectRepository) ? githubRepository : githubSubjectRepository}:environment:${githubEnvironment}'
    audiences: ['api://AzureADTokenExchange']
  }
}

resource deployerRunsCommands 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vm
  name: guid(vm.id, deployer.id, roles.virtualMachineContributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.virtualMachineContributor)
    principalId: deployer.properties.principalId
    principalType: 'ServicePrincipal'
  }
}

// ---------------------------------------------------------------- whole-VM backup (daily, 30 days)
resource vault 'Microsoft.RecoveryServices/vaults@2024-04-01' = if (enableVmBackup) {
  name: 'rsv-${name}'
  location: location
  tags: tags
  sku: { name: 'RS0', tier: 'Standard' }
  properties: { publicNetworkAccess: 'Enabled' }
}

var protectionContainer = 'iaasvmcontainer;iaasvmcontainerv2;${resourceGroup().name};${vmName}'
var protectedItem = 'vm;iaasvmcontainerv2;${resourceGroup().name};${vmName}'

resource vmBackup 'Microsoft.RecoveryServices/vaults/backupFabrics/protectionContainers/protectedItems@2024-04-01' = if (enableVmBackup) {
  name: 'rsv-${name}/Azure/${protectionContainer}/${protectedItem}'
  properties: {
    protectedItemType: 'Microsoft.Compute/virtualMachines'
    policyId: resourceId('Microsoft.RecoveryServices/vaults/backupPolicies', 'rsv-${name}', 'DefaultPolicy')
    sourceResourceId: vm.id
  }
  dependsOn: [vault]
}

// ---------------------------------------------------------------- what GitHub and the scripts need
output resourceGroup string = resourceGroup().name
output vmName string = vm.name
output keyVaultName string = kv.name
output storageAccountName string = storage.name
output backupContainer string = backupContainer
output deployClientId string = deployer.properties.clientId
output tenantId string = subscription().tenantId
output subscriptionId string = subscription().subscriptionId
