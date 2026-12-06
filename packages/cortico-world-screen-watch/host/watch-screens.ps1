param(
  [Parameter(Mandatory = $true)][string]$OutputDir,
  [Parameter(Mandatory = $true)][ValidateRange(1, 30)][int]$SampleIntervalSec,
  [Parameter(Mandatory = $true)][ValidateRange(30, 300)][int]$BatchDurationSec,
  [Parameter(Mandatory = $true)][ValidateRange(1, 30)][int]$FramesPerDisplay
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.IO.Directory]::CreateDirectory($OutputDir) | Out-Null

function Remove-Tree([string]$Path) {
  if ([System.IO.Directory]::Exists($Path)) { [System.IO.Directory]::Delete($Path, $true) }
}

function Select-FrameIndices([int]$Total, [int]$Requested) {
  if ($Total -le 0) { return @() }
  $count = [Math]::Min($Total, [Math]::Max(1, $Requested))
  if ($count -eq 1) { return @([Math]::Floor(($Total - 1) / 2)) }
  $indices = @()
  for ($i = 0; $i -lt $count; $i++) {
    $indices += [int][Math]::Round($i * ($Total - 1) / ($count - 1), [MidpointRounding]::AwayFromZero)
  }
  return $indices
}

function New-ContactSheet([object[]]$Frames, [int]$Width, [int]$Height, [string]$Path) {
  $labelHeight = 32
  $sheet = [System.Drawing.Bitmap]::new($Width, ($Height + $labelHeight) * $Frames.Count)
  $graphics = [System.Drawing.Graphics]::FromImage($sheet)
  $font = [System.Drawing.Font]::new('Arial', 16, [System.Drawing.FontStyle]::Bold)
  $brush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::Black)
  try {
    $graphics.Clear([System.Drawing.Color]::White)
    for ($i = 0; $i -lt $Frames.Count; $i++) {
      $frame = [System.Drawing.Image]::FromFile($Frames[$i].path)
      try {
        $top = $i * ($Height + $labelHeight)
        $graphics.DrawString($Frames[$i].at, $font, $brush, 8, $top + 5)
        $graphics.DrawImage($frame, 0, $top + $labelHeight, $Width, $Height)
      } finally { $frame.Dispose() }
    }
    $sheet.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    $brush.Dispose()
    $font.Dispose()
    $graphics.Dispose()
    $sheet.Dispose()
  }
}

$layout = ''
$batchStartedAt = [DateTimeOffset]::UtcNow
$lastSampleAt = [DateTimeOffset]::MinValue
$samples = @{}
$lastErrors = @{}
$sampleFailures = @{}
$rawDir = Join-Path $OutputDir 'frames'
[System.IO.Directory]::CreateDirectory($rawDir) | Out-Null
$sequence = 0

while ($true) {
  $now = [DateTimeOffset]::UtcNow
  $screens = @([System.Windows.Forms.Screen]::AllScreens | Sort-Object DeviceName)
  $signature = (@($screens | ForEach-Object { '{0}:{1},{2},{3},{4}' -f $_.DeviceName, $_.Bounds.X, $_.Bounds.Y, $_.Bounds.Width, $_.Bounds.Height }) -join '|')
  if ($signature -ne $layout) {
    Get-ChildItem -LiteralPath $rawDir -File -ErrorAction SilentlyContinue | Remove-Item -Force
    $samples = @{}
    $lastErrors = @{}
    $sampleFailures = @{}
    $layout = $signature
    $batchStartedAt = $now
    $lastSampleAt = [DateTimeOffset]::MinValue
  }

  if ($screens.Count -gt 0 -and ($now - $lastSampleAt).TotalSeconds -ge $SampleIntervalSec) {
    $sequence++
    for ($screenIndex = 0; $screenIndex -lt $screens.Count; $screenIndex++) {
      $screen = $screens[$screenIndex]
      $id = [string]$screen.DeviceName
      if (-not $samples.ContainsKey($id)) { $samples[$id] = [System.Collections.Generic.List[object]]::new() }
      try {
        $bounds = $screen.Bounds
        $bitmap = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
          $graphics.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bounds.Size)
          $path = Join-Path $rawDir ('frame-{0:D4}-{1:D8}.png' -f $screenIndex, $sequence)
          $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
          $samples[$id].Add([pscustomobject]@{ path = $path; at = $now.ToString('o') })
          $lastErrors.Remove($id)
        } finally {
          $graphics.Dispose()
          $bitmap.Dispose()
        }
      } catch {
        $lastErrors[$id] = $_.Exception.Message
        $sampleFailures[$id] = $_.Exception.Message
      }
    }
    $lastSampleAt = $now
  }

  if ($screens.Count -gt 0 -and ($now - $batchStartedAt).TotalSeconds -ge $BatchDurationSec) {
    $batchDir = Join-Path $OutputDir ([Guid]::NewGuid().ToString('N'))
    [System.IO.Directory]::CreateDirectory($batchDir) | Out-Null
    $displayRecords = @()
    foreach ($screen in $screens) {
      $id = [string]$screen.DeviceName
      $frames = @($samples[$id])
      $selected = @(Select-FrameIndices $frames.Count $FramesPerDisplay | ForEach-Object { $frames[$_] })
      if ($selected.Count -eq 0) {
        $reason = if ($lastErrors.ContainsKey($id)) { $lastErrors[$id] } else { 'No frames were captured.' }
        $displayRecords += [pscustomobject]@{ id = $id; name = $id; width = $screen.Bounds.Width; height = $screen.Bounds.Height; error = $reason }
        continue
      }
      try {
        $sheetPath = Join-Path $batchDir ('screen-{0}.png' -f $displayRecords.Count)
        New-ContactSheet $selected $screen.Bounds.Width $screen.Bounds.Height $sheetPath
        $displayRecord = [ordered]@{ id = $id; name = $id; width = $screen.Bounds.Width; height = $screen.Bounds.Height; imagePath = $sheetPath }
        if ($sampleFailures.ContainsKey($id)) { $displayRecord.error = $sampleFailures[$id] }
        $displayRecords += [pscustomobject]$displayRecord
      } catch {
        $displayRecords += [pscustomobject]@{ id = $id; name = $id; width = $screen.Bounds.Width; height = $screen.Bounds.Height; error = $_.Exception.Message }
      }
    }
    [pscustomobject]@{
      startedAt = $batchStartedAt.ToString('o')
      endedAt = $now.ToString('o')
      displays = @($displayRecords)
    } | ConvertTo-Json -Depth 8 -Compress | ForEach-Object { [Console]::Out.WriteLine($_); [Console]::Out.Flush() }
    Get-ChildItem -LiteralPath $rawDir -File -ErrorAction SilentlyContinue | Remove-Item -Force
    $samples = @{}
    $lastErrors = @{}
    $sampleFailures = @{}
    $batchStartedAt = $now
  }

  [System.Threading.Thread]::Sleep(100)
}
