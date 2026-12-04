[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string]$Path
)

$ErrorActionPreference = 'Stop'
$card = [xml](Get-Content -LiteralPath $Path -Raw -Encoding utf8)
$svg = $card.DocumentElement
if ($svg.LocalName -ne 'svg' -or $svg.NamespaceURI -ne 'http://www.w3.org/2000/svg') {
    throw 'Expected an SVG streak card.'
}

$theme = $card.CreateElement('g', $svg.NamespaceURI)
$theme.SetAttribute('id', 'signals-theme')
$divider = $card.CreateElement('line', $svg.NamespaceURI)
$divider.SetAttribute('id', 'signals-divider')
$divider.SetAttribute('x1', '5')
$divider.SetAttribute('x2', '735')
$divider.SetAttribute('y1', '.5')
$divider.SetAttribute('y2', '.5')
$divider.SetAttribute('stroke', '#D8DEE8')
[void]$theme.AppendChild($divider)

$existing = $svg.SelectSingleNode('*[@id="signals-theme"]')
if ($existing) {
    [void]$svg.ReplaceChild($theme, $existing)
} else {
    [void]$svg.AppendChild($theme)
}

Set-Content -LiteralPath $Path -Value $card.OuterXml -Encoding utf8

$darkPalette = @{
    '#3D4B67' = '#CDD7EF'
    '#8C601C' = '#F3D494'
    '#AF7B2A' = '#E7B666'
    '#467ACB' = '#82AAFF'
    '#D5DCEA' = '#35435E'
    '#D8DEE8' = '#30394C'
}
foreach ($attribute in $svg.SelectNodes('.//@fill | .//@stroke')) {
    if ($darkPalette.ContainsKey($attribute.Value)) {
        $attribute.Value = $darkPalette[$attribute.Value]
    }
}
$darkPath = Join-Path (Split-Path -Parent (Resolve-Path -LiteralPath $Path).Path) ([System.IO.Path]::GetFileNameWithoutExtension($Path) + '-dark.svg')
Set-Content -LiteralPath $darkPath -Value $card.OuterXml -Encoding utf8
