[CmdletBinding()]
param(
    [string]$SourcePath,
    [string]$OutputPath = (Join-Path $PSScriptRoot '../assets/top-languages.svg')
)

$ErrorActionPreference = 'Stop'
$sourceUrl = 'https://github-stats-extended.vercel.app/api/top-langs/?username=The-time-forever&layout=compact&hide_border=true&bg_color=00000000&title_color=8C601C&text_color=3D4B67&langs_count=8&custom_title=Top%20languages&card_width=350&disable_animations=true'
$palette = @{
    HTML          = '#C99644'
    C             = '#627593'
    Verilog       = '#9377BF'
    Python        = '#467ACB'
    SystemVerilog = '#598D78'
    TypeScript    = '#6D65AD'
    VHDL          = '#A986AA'
    TeX           = '#AF6E7A'
    JavaScript    = '#C49B60'
    CSS           = '#54899C'
    Rust          = '#C47961'
    'C++'         = '#6C86A5'
    Astro         = '#A66CAC'
}

$source = if ($SourcePath) {
    Get-Content -LiteralPath $SourcePath -Raw -Encoding utf8
} else {
    (Invoke-WebRequest -Uri $sourceUrl -TimeoutSec 25).Content
}

$settings = [System.Xml.XmlReaderSettings]::new()
$settings.DtdProcessing = [System.Xml.DtdProcessing]::Prohibit
$settings.XmlResolver = $null
$document = [System.Xml.XmlDocument]::new()
$document.PreserveWhitespace = $true
$reader = [System.Xml.XmlReader]::Create([System.IO.StringReader]::new($source), $settings)
try {
    $document.Load($reader)
} finally {
    $reader.Dispose()
}

$namespaces = [System.Xml.XmlNamespaceManager]::new($document.NameTable)
$namespaces.AddNamespace('svg', 'http://www.w3.org/2000/svg')
$card = $document.SelectSingleNode('/svg:svg', $namespaces)
if (-not $card) {
    throw 'The response is not an SVG card.'
}
$segments = $document.SelectNodes('//svg:rect[@data-testid="lang-progress"]', $namespaces)
$labels = $document.SelectNodes('//svg:text[@data-testid="lang-name"]', $namespaces)
if ($segments.Count -eq 0 -or $segments.Count -ne $labels.Count) {
    throw 'The source card does not contain matching compact-layout segments and legend entries.'
}

$recolored = 0
for ($index = 0; $index -lt $labels.Count; $index++) {
    $label = $labels[$index]
    $match = [regex]::Match($label.InnerText.Trim(), '^(?<name>.+?)\s+\d+(?:\.\d+)?%$')
    $dot = $label.ParentNode.SelectSingleNode('./svg:circle', $namespaces)
    $segment = $segments[$index]
    if (-not $match.Success -or -not $dot -or $dot.GetAttribute('fill') -ne $segment.GetAttribute('fill')) {
        throw "Cannot match bar segment $($index + 1) to its language legend entry."
    }

    $name = $match.Groups['name'].Value
    if ($palette.ContainsKey($name)) {
        $segment.SetAttribute('fill', $palette[$name])
        $dot.SetAttribute('fill', $palette[$name])
        $recolored++
    }
}

function Write-LanguageCard($Destination) {
    $temporary = $Destination + '.' + [System.Guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $svg = ($document.OuterXml -replace '(?m)[ \t]+(?=\r?$)', '').TrimEnd()
        [System.IO.File]::WriteAllText($temporary, $svg + "`n", [System.Text.UTF8Encoding]::new($false))
        Move-Item -LiteralPath $temporary -Destination $Destination -Force
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary }
    }
}

$destination = [System.IO.Path]::GetFullPath($OutputPath)
$darkDestination = Join-Path ([System.IO.Path]::GetDirectoryName($destination)) ([System.IO.Path]::GetFileNameWithoutExtension($destination) + '-dark.svg')
Write-LanguageCard $destination

$style = $document.CreateElement('style', $card.NamespaceURI)
$style.InnerText = '.header { fill: #F3D494; } .lang-name { fill: #CDD7EF; }'
[void]$card.AppendChild($style)
Write-LanguageCard $darkDestination
Write-Output "Recolored $recolored of $($labels.Count) languages in the light and dark cards."
