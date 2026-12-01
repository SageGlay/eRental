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
$baseVersions = @('20261102083451','20261103045746','20261103103035','20261103203100','20261103204421','20261105115354','20261105121542','20261112171452','20261119184647','20261125190326','20261127090000','20261127090001','20261127095438','20261127095520')
$previous = $baseVersions[-1]
$allFiles = @(Get-ChildItem 'supabase/migrations' -File -Filter '*.sql' | Sort-Object Name)
foreach ($entry in $allFiles) {
    if ($entry.Name -notmatch '^\d{14}_.+\.sql$') { throw "Unexpected migration filename: $($entry.Name)" }
}
$baseFiles = @($allFiles | Where-Object { $baseVersions -contains $_.Name.Substring(0,14) })
$baseFound = @($baseFiles | ForEach-Object { $_.Name.Substring(0,14) })
if (($baseFound -join ',') -ne ($baseVersions -join ',')) { throw 'Expected all 14 original predecessor versions.' }
$newFiles = @($allFiles | Where-Object { $baseVersions -notcontains $_.Name.Substring(0,14) })
if ($newFiles.Count -gt $names.Count) { throw 'Unexpected extra migrations.' }
foreach ($name in $names) {
    $source = "supabase/proposals/$name.sql"
    if (-not (Test-Path $source)) { throw "Missing proposal: $source" }
    $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $source).Path)
    if ([System.Text.Encoding]::UTF8.GetString($bytes).Contains([string][char]13)) { throw "Non-LF source: $source" }
}
# Validate the entire existing prefix before modifying anything.
for ($i=0; $i -lt $newFiles.Count; $i++) {
    $entry = $newFiles[$i]
    $name = $names[$i]
    $version = $entry.Name.Substring(0,14)
    if ($version -le $previous -or $entry.Name.Substring(15) -ne "$name.sql") { throw "Unexpected migration sequence: $($entry.Name)" }
    if ($entry.Length -eq 0) {
        if ($i -ne $newFiles.Count-1) { throw "Empty file inside completed sequence: $($entry.Name)" }
    } elseif ((Get-FileHash "supabase/proposals/$name.sql").Hash -ne (Get-FileHash $entry.FullName).Hash) {
        throw "Existing migration content differs; refusing to overwrite: $($entry.Name)"
    }
    $previous = $version
}
npx.cmd --yes supabase@2.122.1 migration new --help
if ($LASTEXITCODE -ne 0) { throw 'CLI migration command unavailable.' }
$previous = $baseVersions[-1]
foreach ($name in $names) {
    $migrationFiles = @(Get-ChildItem 'supabase/migrations' -File -Filter "*_$name.sql")
    if ($migrationFiles.Count -eq 0) {
        Start-Sleep -Milliseconds 1100
        npx.cmd --yes supabase@2.122.1 migration new $name
        if ($LASTEXITCODE -ne 0) { throw "CLI migration creation failed: $name" }
        $migrationFiles = @(Get-ChildItem 'supabase/migrations' -File -Filter "*_$name.sql")
    }
    if ($migrationFiles.Count -ne 1 -or $migrationFiles[0].Name -notmatch '^\d{14}_') { throw "Unexpected generated filename: $name" }
    $target = $migrationFiles[0]
    $version = $target.Name.Substring(0,14)
    if ($version -le $previous) { throw "Migration order check failed: $name" }
    if ($target.Length -eq 0) {
        Copy-Item "supabase/proposals/$name.sql" $target.FullName
    }
    if ((Get-FileHash "supabase/proposals/$name.sql").Hash -ne (Get-FileHash $target.FullName).Hash) { throw "Byte check failed: $name" }
    Write-Host ("VERIFIED " + $target.Name + " " + (Get-FileHash $target.FullName).Hash)
    $previous = $version
}
Write-Host '16 VERSIONED MIGRATIONS GENERATED; no database changes. Review the files, then clean local replay.'
