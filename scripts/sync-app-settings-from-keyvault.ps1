[CmdletBinding()]
param(
  [string]$VaultName = "kv-love-letter-mailbox",
  [string]$StaticWebAppName = "love-letter-app",
  [string]$ResourceGroup = "love-letter-mailbox"
)

$ErrorActionPreference = "Stop"

$secretMap = [ordered]@{
  STORAGE_ACCOUNT_NAME      = "storage-account-name"
  STORAGE_ACCOUNT_KEY       = "storage-account-key"
  JWT_SECRET                = "jwt-secret"
  ACS_ENDPOINT              = "acs-endpoint"
  ACS_KEY                   = "acs-key"
  CONTENT_SAFETY_ENDPOINT   = "content-safety-endpoint"
  CONTENT_SAFETY_KEY        = "content-safety-key"
}

$subscriptionId = az account show --query id -o tsv
if ([string]::IsNullOrWhiteSpace($subscriptionId)) {
  throw "Azure CLI is not logged in or no subscription is selected."
}

$current = az staticwebapp appsettings list `
  --name $StaticWebAppName `
  --resource-group $ResourceGroup `
  -o json | ConvertFrom-Json

$properties = [ordered]@{}
foreach ($property in $current.properties.PSObject.Properties) {
  $properties[$property.Name] = $property.Value
}

try {
  foreach ($entry in $secretMap.GetEnumerator()) {
    $value = az keyvault secret show `
      --vault-name $VaultName `
      --name $entry.Value `
      --query value `
      -o tsv

    if ([string]::IsNullOrWhiteSpace($value)) {
      throw "Key Vault secret '$($entry.Value)' is missing or blank."
    }

    $properties[$entry.Key] = $value
  }

  $payloadPath = Join-Path ([System.IO.Path]::GetTempPath()) ("swa-appsettings-" + [guid]::NewGuid().ToString("N") + ".json")
  @{ properties = $properties } |
    ConvertTo-Json -Depth 10 |
    Set-Content -LiteralPath $payloadPath -Encoding utf8NoBOM

  $uri = "https://management.azure.com/subscriptions/$subscriptionId/resourceGroups/$ResourceGroup/providers/Microsoft.Web/staticSites/$StaticWebAppName/config/appsettings?api-version=2024-04-01"

  az rest `
    --method put `
    --uri $uri `
    --body "@$payloadPath" `
    --only-show-errors | Out-Null
} finally {
  if ($payloadPath -and (Test-Path -LiteralPath $payloadPath)) {
    Remove-Item -LiteralPath $payloadPath -Force -ErrorAction SilentlyContinue
  }
}

Write-Host "Synced $($secretMap.Count) app settings from Key Vault '$VaultName' to Static Web App '$StaticWebAppName'."
