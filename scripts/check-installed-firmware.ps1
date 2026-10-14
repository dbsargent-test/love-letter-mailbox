[CmdletBinding()]
param(
  [string]$StaticWebAppName = "love-letter-app",
  [string]$ResourceGroup = "love-letter-mailbox"
)

$ErrorActionPreference = "Stop"

$settings = az staticwebapp appsettings list `
  --name $StaticWebAppName `
  --resource-group $ResourceGroup `
  -o json | ConvertFrom-Json

$accountName = $settings.properties.STORAGE_ACCOUNT_NAME
$accountKey = $settings.properties.STORAGE_ACCOUNT_KEY

if ([string]::IsNullOrWhiteSpace($accountName) -or [string]::IsNullOrWhiteSpace($accountKey)) {
  throw "Static Web App storage settings are missing."
}

Write-Host "Configured OTA release:"
[pscustomobject]@{
  Enabled = $settings.properties.FIRMWARE_RELEASE_ENABLED
  Version = $settings.properties.FIRMWARE_VERSION
  BlobName = $settings.properties.FIRMWARE_BLOB_NAME
  Sha256Configured = -not [string]::IsNullOrWhiteSpace($settings.properties.FIRMWARE_SHA256)
} | Format-Table -AutoSize

Write-Host "Latest installed device firmware:"
az storage entity query `
  --account-name $accountName `
  --account-key $accountKey `
  --table-name deviceStatus `
  --query "items[].{mailbox:PartitionKey, firmwareVersion:firmwareVersion, receivedAt:receivedAt, lastPollStatus:lastPollStatus, lastErrorCode:lastErrorCode}" `
  -o table
