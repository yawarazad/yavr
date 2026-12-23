"""Pack the VS Code extension. The same sources always give the same file."""
from hashlib import sha256
import json
from pathlib import Path
from xml.sax.saxutils import escape
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "editors/vscode"
FILES = ["package.json", "extension.js", "language-configuration.json",
         "syntaxes/yavr.tmLanguage.json", "README.md", "LICENSE"]


def main():
    about = json.loads((SOURCE / "package.json").read_text(encoding="utf-8"))
    manifest = f"""<?xml version="1.0" encoding="utf-8"?>
<PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011">
  <Metadata>
    <Identity Language="en-US" Id="{about['name']}" Version="{about['version']}" Publisher="{about['publisher']}" />
    <DisplayName>{escape(about['displayName'])}</DisplayName>
    <Description xml:space="preserve">{escape(about['description'])}</Description>
    <Categories>{escape(','.join(about['categories']))}</Categories>
    <Properties>
      <Property Id="Microsoft.VisualStudio.Code.Engine" Value="{escape(about['engines']['vscode'])}" />
    </Properties>
  </Metadata>
  <Installation><InstallationTarget Id="Microsoft.VisualStudio.Code" /></Installation>
  <Dependencies />
  <Assets>
    <Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true" />
    <Asset Type="Microsoft.VisualStudio.Services.Content.Details" Path="extension/README.md" Addressable="true" />
  </Assets>
</PackageManifest>
"""
    types = '<?xml version="1.0" encoding="utf-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    for extension in ("json", "js", "md", "vsixmanifest"):
        types += f'<Default Extension=".{extension}" ContentType="{"application/json" if extension == "json" else "text/plain"}" />'
    types += '<Override PartName="/extension/LICENSE" ContentType="text/plain" /></Types>\n'
    members = {"extension.vsixmanifest": manifest.encode(), "[Content_Types].xml": types.encode()}
    members.update({"extension/" + name: (SOURCE / name).read_bytes() for name in FILES})
    out = ROOT / "docs/downloads" / f"yavr-vscode-{about['version']}.vsix"
    # Stored without compression, so the bytes do not depend on the zlib in use.
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as archive:
        for name, data in members.items():
            entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o644 << 16
            archive.writestr(entry, data)
    print(sha256(out.read_bytes()).hexdigest(), "", out.name)


if __name__ == "__main__":
    main()
