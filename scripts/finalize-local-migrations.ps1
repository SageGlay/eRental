# Run from the dedicated local rehearsal clone. Generates files only; no DB writes.
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (-not (Test-Path 'supabase/config.toml') -or
    -not ((Get-Content 'supabase/config.toml' -Raw) -match '(?m)^project_id\s*=\s*"erental-rehearsal"\s*$') -or
    (Test-Path 'supabase/.temp/project-ref')) { throw 'Use the dedicated unlinked local rehearsal clone.' }

$names = @(
 'rental_application_screening','rental_agreements_handover','renter_evaluations',
 'rental_availability_history','secure_online_contracts','secure_sandbox_checkout',
 'secure_handover_evidence','secure_handover_payout','secure_return_settlement',
 'secure_dispute_recovery','secure_transaction_audit','secure_dashboards_analytics',
 'platform_admin_controls','platform_admin_workspace','secure_financial_center','secure_email_preferences'
)
$before = @(Get-ChildItem 'supabase/migrations' -Filter '*.sql')
if ($before.Count -ne 14) { throw 'Expected exactly 14 predecessor migrations; do not rerun over partially generated files.' }
$previous = '20261127095520'
foreach ($name in $names) {
    $source = "supabase/proposals/$name.sql"
    if (-not (Test-Path $source)) { throw "Missing proposal: $source" }
    $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $source))
    if ([System.Text.Encoding]::UTF8.GetString($bytes).Contains([string][char]13)) { throw "Non-LF source: $source" }
}
npx.cmd --yes supabase@2.122.1 migration new --help
if ($LASTEXITCODE -ne 0) { throw 'CLI migration command unavailable.' }
foreach ($name in $names) {
    Start-Sleep -Milliseconds 1100
    npx.cmd --yes supabase@2.122.1 migration new $name
    if ($LASTEXITCODE -ne 0) { throw "CLI migration creation failed: $name" }
    $matches = @(Get-ChildItem 'supabase/migrations' -Filter "*_$name.sql")
    if ($matches.Count -ne 1 -or $matches[0].Name -notmatch '^\d{14}_') { throw "Unexpected generated filename: $name" }
    $target = $matches[0]
    $version = $target.Name.Substring(0,14)
    if ($version -le $previous -or $target.Length -ne 0) { throw "Migration order or empty-file check failed: $name" }
    Copy-Item "supabase/proposals/$name.sql" $target.FullName
    if ((Get-FileHash "supabase/proposals/$name.sql").Hash -ne (Get-FileHash $target.FullName).Hash) { throw "Byte check failed: $name" }
    Write-Host ("VERIFIED " + $target.Name + " " + (Get-FileHash $target.FullName).Hash)
    $previous = $version
}
Write-Host '16 VERSIONED MIGRATIONS GENERATED; no database changes. Review the files, then clean local replay.'
