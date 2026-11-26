#!/usr/bin/env python3
"""Fabrique zyphro-onglets-<version>.vsix sans vsce (zip + manifeste VSIX)."""
import json, zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
pkg = json.loads((ROOT / "package.json").read_text())
FILES = ["package.json", "extension.js", "LICENSE.md", "README.md"]
out = ROOT / f"{pkg['name']}-{pkg['version']}.vsix"
manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
 <Metadata>
  <Identity Language="en-US" Id="{pkg['name']}" Version="{pkg['version']}" Publisher="{pkg['publisher']}"/>
  <DisplayName>{pkg['displayName']}</DisplayName>
  <Description xml:space="preserve">{pkg['description']}</Description>
  <Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="{pkg['engines']['vscode']}"/>
  <Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="workspace"/></Properties>
 </Metadata>
 <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation>
 <Dependencies/>
 <Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets>
</PackageManifest>"""
types = """<?xml version="1.0" encoding="utf-8"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension=".json" ContentType="application/json"/><Default Extension=".js" ContentType="application/javascript"/>
<Default Extension=".md" ContentType="text/markdown"/><Default Extension=".vsixmanifest" ContentType="text/xml"/>
</Types>"""
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
    z.writestr("extension.vsixmanifest", manifest)
    z.writestr("[Content_Types].xml", types)
    for f in FILES:
        z.write(ROOT / f, f"extension/{f}")
print(out)
