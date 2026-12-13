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
  if ($Frames.Count -eq 0) { throw 'A contact sheet requires at least one frame.' }
  $maxEdge = 1600
  $labelHeight = 32
  $columns = [Math]::Min(2, $Frames.Count)
  $rows = [int][Math]::Ceiling($Frames.Count / [double]$columns)
  $cellWidth = [Math]::Min($Width, [Math]::Floor($maxEdge / $columns))
  $cellHeight = [Math]::Floor($cellWidth * $Height / [double]$Width)
  if ($rows * ($cellHeight + $labelHeight) -gt $maxEdge) {
    $cellHeight = [Math]::Min($cellHeight, [Math]::Floor($maxEdge / $rows) - $labelHeight)
    $cellWidth = [Math]::Floor($cellHeight * $Width / [double]$Height)
  }
  $sheet = [System.Drawing.Bitmap]::new(($columns * $cellWidth), ($rows * ($cellHeight + $labelHeight)))
  $graphics = [System.Drawing.Graphics]::FromImage($sheet)
  $font = [System.Drawing.Font]::new('Arial', 16, [System.Drawing.FontStyle]::Bold)
  $brush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::Black)
  $encoder = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' } | Select-Object -First 1
  $encoderParams = [System.Drawing.Imaging.EncoderParameters]::new(1)
  $encoderParams.Param[0] = [System.Drawing.Imaging.EncoderParameter]::new([System.Drawing.Imaging.Encoder]::Quality, [long]75)
  try {
    $graphics.Clear([System.Drawing.Color]::White)
    for ($i = 0; $i -lt $Frames.Count; $i++) {
      $frame = [System.Drawing.Image]::FromFile($Frames[$i].path)
      try {
        $column = $i % $columns
        $row = [Math]::Floor($i / $columns)
        $left = $column * $cellWidth
        $top = $row * ($cellHeight + $labelHeight)
        $graphics.DrawString($Frames[$i].at, $font, $brush, $left + 8, $top + 5)
        $graphics.DrawImage($frame, $left, $top + $labelHeight, $cellWidth, $cellHeight)
      } finally {
        $frame.Dispose()
      }
    }
    $sheet.Save($Path, $encoder, $encoderParams)
  } finally {
    $encoderParams.Dispose()
    $brush.Dispose()
    $font.Dispose()
    $graphics.Dispose()
    $sheet.Dispose()
  }
}
