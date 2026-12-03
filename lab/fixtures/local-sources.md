# Locally generated compatibility fixtures

The two documents below contain original English content created for these tests. The committed binaries capture the producer output directly. Regeneration can change timestamps, document identifiers, embedded font subsets or bytes across software versions. The SHA-256 hashes identify the checked-in copies.

## Google Chrome print

[Surface observations](./chrome-surface-observations.pdf) was printed by Google Chrome 158.0.8127.107 on macOS from the self-contained [HTML source](./chrome-source.html). The [print script](./print-chrome.py) passes the page as a data URL, disables browser headers and footers, and launches a fresh temporary profile with background networking disabled. From the repository root, run the following with an installed Chrome executable on the path.

```sh
python3 lab/fixtures/print-chrome.py google-chrome
```

- SHA-256 `7d141750d5e72afa49599b647b349d825c75a9e4759033bbb2804d49a7eceae1`
- PDF 1.4, 99,945 bytes, two tagged pages, classic cross-reference table.
- The PDF's Producer field is `Skia/PDF m158`. Its Creator field identifies `HeadlessChrome/158.0.0.0`.
- Its page-content streams are objects 10 and 12. They inflate to 8,630 and 9,743 bytes, giving 9,134 usable UTF-8 message bytes after framing.

## Synthetic scan

[A ridge in profile](./scan-ridge-profile.pdf) contains an original diagram drawn entirely in grayscale pixels. The [generator](./make-scan.py) draws the lettering and curve with Pillow 13.0.0 and embeds that raster at full page size with ReportLab 4.4.9. No physical scanner or OCR software participated. With those Python packages installed, regenerate it from the repository root.

```sh
python3 lab/fixtures/make-scan.py
```

- SHA-256 `1614534d917ebc63ca8aecdd6463493c6aac72c73421d4a2923eb6409fc9f666`
- PDF 1.3, 13,993 bytes, one 360 × 480 pt page, classic cross-reference table.
- The Producer field is `ReportLab PDF Library - (opensource)`. Its Creator field identifies `make-scan.py`.
- Poppler lists exactly one 720 × 960 pixel, 8-bit grayscale image at 144 ppi. The page-content stream in object 8 paints this image once using a full-page transform. Text extraction yields zero words.
- The Flate page-content stream inflates to 71 bytes, providing 35 carrier bytes. The envelope requires 52 bytes, leaving zero usable message capacity. The image samples are outside the application's carrier set.

To inspect the committed inputs directly, use `pdfinfo` on either file, `pdfimages -list` and `pdftotext` on the scan, and `shasum -a 256` on each binary.
