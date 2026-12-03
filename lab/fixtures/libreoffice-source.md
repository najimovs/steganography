# LibreOffice Writer fixture

The one-page field log uses original, fictional observations. It was exported locally through LibreOffice's Writer PDF filter. The flat OpenDocument source below reproduces the page.

The PDF embeds subsets of Liberation Sans Regular and Bold 2.1.5, © 2010 Google Corporation and © 2012 Red Hat, Inc., under the SIL Open Font License 1.1. [Liberation Fonts license](https://github.com/liberationfonts/liberation-fonts/blob/main/LICENSE)

## Recorded export

| Field | Value |
| --- | --- |
| File | `libreoffice-writer.pdf` |
| SHA-256 | `dff8cc7d01ad6756709fb06b4ad701fec1765a9cfee84a3b0141f93482d072b9` |
| Writer build reported by `soffice --version` | `LibreOfficeDev 26.8.0.0.alpha0 2c87e51eeaa2b413ff4ae097b2705eea1995d8e5` |
| PDF creator and producer | `Writer` / `LibreOfficeDev 26.8.0.0.alpha0 (AARCH64)` |
| Title | North ridge field log |
| Format | Tagged PDF 1.7, one A4 page, classic cross-reference table, 23,640 bytes |

## Regenerate

Run from the repository root with LibreOffice on your path. The source is a flat OpenDocument Text file. Creation times, document IDs, and font versions can vary between exports.

```sh
workdir="$(mktemp -d)"
awk '/^```xml$/ {copy=1; next} /^```$/ {copy=0} copy' lab/fixtures/libreoffice-source.md > "$workdir/libreoffice-writer.fodt"
soffice "-env:UserInstallation=file://$workdir/profile" --headless --convert-to pdf:writer_pdf_Export --outdir "$workdir" "$workdir/libreoffice-writer.fodt"
pdfinfo "$workdir/libreoffice-writer.pdf"
```

```xml
<?xml version="1.0" encoding="UTF-8"?>
<office:document office:version="1.3" office:mimetype="application/vnd.oasis.opendocument.text"
 xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0"
 xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0"
 xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0"
 xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"
 xmlns:dc="http://purl.org/dc/elements/1.1/">
  <office:meta><dc:title>North ridge field log</dc:title></office:meta>
  <office:styles>
    <style:default-style style:family="paragraph">
      <style:paragraph-properties fo:line-height="135%" fo:margin-bottom="0.14in"/>
      <style:text-properties fo:font-family="Liberation Sans" fo:font-size="12pt" fo:color="#26313b"/>
    </style:default-style>
    <style:style style:name="Title" style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="0.30in"/>
      <style:text-properties fo:font-size="26pt" fo:font-weight="bold"/>
    </style:style>
  </office:styles>
  <office:body><office:text>
    <text:p text:style-name="Title">North ridge field log</text:p>
    <text:p>Three observation points follow the gravel path from the bridge to the ridge. Distance markers are measured from the south gate.</text:p>
    <text:p>Station A, 120 m. The path passes a shallow channel. Rounded stones are visible at the edge of the stream.</text:p>
    <text:p>Station B, 430 m. The path bends west at the clearing. A low stone wall runs along the north side.</text:p>
    <text:p>Station C, 760 m. The last marker stands beside a split boulder. The ridge is visible beyond the tree line.</text:p>
  </office:text></office:body>
</office:document>
```
