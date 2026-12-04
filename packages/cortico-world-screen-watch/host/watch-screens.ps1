param(
  [Parameter(Mandatory = $true)][int] $SampleIntervalSec,
  [Parameter(Mandatory = $true)][int] $BatchDurationSec,
  [Parameter(Mandatory = $true)][int] $FramesPerDisplay,
  [Parameter(Mandatory = $true)][string] $OutputDir
)

$ErrorActionPreference = 'Stop'
[void](New-Item -ItemType Directory -Force -Path $OutputDir)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ScreenWatchDpi {
  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
}
'@
[void][ScreenWatchDpi]::SetProcessDpiAwarenessContext([IntPtr](-4))
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Get-Screens {
  return @([System.Windows.Forms.Screen]::AllScreens | Sort-Object DeviceName)
}

function Get-LayoutSignature($Screens) {
  return (($Screens | ForEach-Object {
    '{0}|{1}|{2}|{3}|{4}' -f $_.DeviceName, $_.Bounds.X, $_.Bounds.Y, $_.Bounds.Width, $_.Bounds.Height
  }) -join ';')
}

function Select-FrameIndices([int] $Total, [int] $Requested) {
  if ($Total -le 0) { return @() }
  $count = [Math]::Min($Total, [Math]::Max(1, $Requested))
  if ($count -eq 1) { return @([Math]::Floor(($Total - 1) / 2)) }
  $indices = @()
  for ($i = 0; $i -lt $count; $i++) {
    $indices += [int][Math]::Round($i * ($Total - 1) / ($count - 1), [MidpointRounding]::AwayFromZero)
  }
  return $indices
}

function Write-ContactSheet($Frames, [string] $Path, [int] $Requested) {
  $indices = @(Select-FrameIndices $Frames.Count $Requested)
  $panels = @()
  foreach ($index in $indices) {
    $image = [System.Drawing.Image]::FromFile($Frames[$index].Path)
    $width = [Math]::Min(640, $image.Width)
    $height = [Math]::Max(1, [int][Math]::Round($image.Height * $width / $image.Width))
    $panels += [pscustomobject]@{ Image = $image; Width = $width; Height = $height; At = $Frames[$index].At }
  }
  $columns = [Math]::Min(3, $panels.Count)
  $rows = [int][Math]::Ceiling($panels.Count / $columns)
  $cellWidth = ($panels | Measure-Object -Property Width -Maximum).Maximum
  $cellHeight = ($panels | Measure-Object -Property Height -Maximum).Maximum + 32
  $bitmap = [System.Drawing.Bitmap]::new([int]($cellWidth * $columns), [int]($cellHeight * $rows))
  $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
  $font = [System.Drawing.Font]::new('Segoe UI', 10)
  $brush = [System.Drawing.Brushes]::White
  try {
    $graphics.Clear([System.Drawing.Color]::FromArgb(24, 24, 24))
    for ($i = 0; $i -lt $panels.Count; $i++) {
      $panel = $panels[$i]
      $x = ($i % $columns) * $cellWidth
      $y = [Math]::Floor($i / $columns) * $cellHeight
      $graphics.DrawImage($panel.Image, $x, $y + 32, $panel.Width, $panel.Height)
      $graphics.DrawString($panel.At, $font, $brush, $x + 6, $y + 7)
    }
    $bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
  } finally {
    foreach ($panel in $panels) { $panel.Image.Dispose() }
    $font.Dispose()
    $graphics.Dispose()
    $bitmap.Dispose()
  }
}

$activeBatchDir = $null
try {
  while ($true) {
    $screens = @(Get-Screens)
    if ($screens.Count -eq 0) { Start-Sleep -Seconds $SampleIntervalSec; continue }
    $signature = Get-LayoutSignature $screens
    $batchId = [Guid]::NewGuid().ToString('N')
    $activeBatchDir = Join-Path $OutputDir $batchId
    $rawDir = Join-Path $activeBatchDir 'raw'
    [void](New-Item -ItemType Directory -Force -Path $rawDir)
    $frames = @{}
    $errors = @{}
    foreach ($screen in $screens) {
      $frames[$screen.DeviceName] = New-Object 'System.Collections.Generic.List[object]'
      $errors[$screen.DeviceName] = $null
    }
    $startedAt = [DateTimeOffset]::UtcNow.ToString('o')
    $clock = [System.Diagnostics.Stopwatch]::StartNew()
    $sampleNumber = 0
    $layoutChanged = $false

    while ($clock.Elapsed.TotalSeconds -lt $BatchDurationSec) {
      $currentScreens = @(Get-Screens)
      if ((Get-LayoutSignature $currentScreens) -ne $signature) {
        $layoutChanged = $true
        break
      }
      $sampleNumber++
      $at = [DateTimeOffset]::UtcNow.ToString('o')
      foreach ($screen in $currentScreens) {
        $key = $screen.DeviceName
        $safeId = [regex]::Replace($key, '[^A-Za-z0-9._-]', '_')
        $path = Join-Path $rawDir ('{0}-{1:D4}.png' -f $safeId, $sampleNumber)
        try {
          $bounds = $screen.Bounds
          $bitmap = [System.Drawing.Bitmap]::new($bounds.Width, $bounds.Height)
          $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
          try {
            $graphics.CopyFromScreen($bounds.X, $bounds.Y, 0, 0, $bitmap.Size)
            $bitmap.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
          } finally {
            $graphics.Dispose()
            $bitmap.Dispose()
          }
          $frames[$key].Add([pscustomobject]@{ Path = $path; At = $at })
        } catch {
          $errors[$key] = $_.Exception.Message
          Remove-Item -Force -ErrorAction SilentlyContinue $path
        }
      }
      $remaining = $BatchDurationSec - $clock.Elapsed.TotalSeconds
      if ($remaining -gt 0) { Start-Sleep -Milliseconds ([Math]::Max(1, [Math]::Min($SampleIntervalSec * 1000, [int]($remaining * 1000)))) }
    }

    if ($layoutChanged) {
      Remove-Item -Recurse -Force $activeBatchDir
      $activeBatchDir = $null
      continue
    }

    $endedAt = [DateTimeOffset]::UtcNow.ToString('o')
    $displayRecords = @()
    foreach ($screen in $screens) {
      $key = $screen.DeviceName
      $screenFrames = $frames[$key]
      $safeId = [regex]::Replace($key, '[^A-Za-z0-9._-]', '_')
      $record = [ordered]@{
        id = $key
        name = $key
        width = $screen.Bounds.Width
        height = $screen.Bounds.Height
        fromAt = if ($screenFrames.Count) { $screenFrames[0].At } else { $startedAt }
        toAt = if ($screenFrames.Count) { $screenFrames[$screenFrames.Count - 1].At } else { $endedAt }
      }
      if ($screenFrames.Count -gt 0) {
        $imagePath = Join-Path $activeBatchDir ($safeId + '.png')
        try {
          Write-ContactSheet $screenFrames $imagePath $FramesPerDisplay
          $record.imagePath = $imagePath
        } catch {
          $record.error = $_.Exception.Message
          Remove-Item -Force -ErrorAction SilentlyContinue $imagePath
        }
      } else {
        if ($errors[$key]) { $record.error = $errors[$key] }
        else { $record.error = 'No frame was captured' }
      }
      $displayRecords += [pscustomobject]$record
    }
    Remove-Item -Recurse -Force $rawDir
    $batch = [pscustomobject]@{ batchId = $batchId; startedAt = $startedAt; endedAt = $endedAt; displays = $displayRecords }
    $recordPath = Join-Path $activeBatchDir 'batch.json'
    $json = $batch | ConvertTo-Json -Depth 6 -Compress
    [System.IO.File]::WriteAllText($recordPath, $json, [System.Text.UTF8Encoding]::new($false))
    Write-Output ([Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($recordPath)))
    $activeBatchDir = $null
  }
} finally {
  if ($activeBatchDir -and (Test-Path $activeBatchDir)) { Remove-Item -Recurse -Force $activeBatchDir }
}
