[CmdletBinding()]
param(
  [string]$VaultName = "kv-love-letter-mailbox"
)

$ErrorActionPreference = "Stop"

az keyvault secret list `
  --vault-name $VaultName `
  --query "[].{name:name, enabled:attributes.enabled, updated:attributes.updated}" `
  -o table
