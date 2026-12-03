# steganolab

steganolab processes files locally in three workspaces. **PDF** hides encrypted text in a PDF page content stream and preserves the rendered document. **Images** hides one image file inside the pixels of another. **Payload** uses a secret key to encrypt text or a file and select the cover pixels where it is stored.

## Run locally

Use Node.js 24 LTS or newer and pnpm. From this directory, run:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the local URL printed by Vite. Scroll through the three animated banners on the overview (`#/`), then open a workspace to use your own files. Each workspace opens directly to its editor. The processing illustrations run once per action and pause when the browser tab is in the background. With reduced motion enabled, they show a short sequence of stills.

The PDF workspace (`#/pdf`) accepts a local PDF or the built-in Terrain Studies sample, available with **Use sample PDF**. Enter a message and password, choose **Hide message**, and save the result with **Download PDF**. The file picker shows a proof of the first page. During embedding, letters from your message turn into marks beneath that page. Open **Document preview** to inspect the selected or exported PDF. To recover a message, select **Recover**, open the saved PDF, and enter the original password.

`pnpm build` type-checks the project and creates the static application in `dist/`. Use `pnpm preview` to serve that build locally. The browser requires WebAssembly, Web Crypto, web workers, and Compression Streams. Serve over localhost or HTTPS. The app loads its worker, PDF.js rendering resources, and sample from its own origin. Selected files, passwords, and secret text are processed in memory and are never uploaded.

## Hide an image inside another image

Open **Images** (`#/image`). Select a cover image (A) and the image file to hide (B). Enter a password and choose **Hide image**. The selected pictures break into pixel tiles, B’s tiles merge into A’s, and the cover reassembles. The download becomes available when both the animation and local encryption finish. Reduced motion shows a shorter, still sequence. To recover B later, choose **Recover**, open the saved PNG, and enter the same password. The download contains the original file bytes of B, including its original encoding.

A and B can be PNG, JPEG, or WebP, up to 64 MiB and 16 million pixels each, with a maximum of 8192 pixels per side. The cover is exported as a single PNG frame at its decoded dimensions. The browser needs worker support for `createImageBitmap` and `OffscreenCanvas`.

Capacity depends on the number of fully opaque pixels in A and the file size of B. Each opaque pixel contributes one low bit from each of its red, green, and blue channels. Available bytes equal `max(0, floor(opaque pixels × 3 / 8) − 52)`. An opaque 1024 × 1024 cover holds 393,164 bytes. If B exceeds capacity, choose a larger cover or a smaller file for B.

The image envelope uses the identifier `IMS1`, a four-byte big-endian file length, and the same salt, nonce, and authenticated encryption as the PDF envelope below. The identifier and length can be detected by inspecting pixel bits. Keep the downloaded PNG intact. Resizing, editing the colors, or converting the result to JPEG can destroy the embedded data.

## Hide a keyed payload in an image

Open **Payload** (`#/payload`), select a cover, then enter text or choose a file. Enter the secret key and choose **Hide payload**. The routing illustration carries text glyphs or file packets into the selected cover before the PNG is ready to download. To recover the payload, open that PNG in the same workspace and enter the exact same key. The page displays recovered text and offers recovered files as downloads. The cover limits and PNG handling are the same as for **Images**.

The `KPS1` format stores its public identifier, plaintext length, 16-byte random salt, and 12-byte random nonce in the first 96 fully opaque pixels. Argon2id and HKDF-SHA-256 derive separate keys for authenticated encryption and pixel selection. A partial Fisher–Yates shuffle driven by AES-CTR selects distinct opaque pixels beyond the header. Their RGB low bits carry the AES-256-GCM ciphertext and authentication tag. The same secret key and stored salt reproduce the selection during recovery. Inspection can still identify the public header and payload length. Editing or resizing the PNG can prevent recovery.

The encrypted content starts with a one-byte type and a two-byte big-endian UTF-8 filename length, followed by the filename (for a file) and the payload bytes. For an opaque 1024 × 1024 cover, 393,161 bytes are available for UTF-8 text, or for the filename and file bytes together.

## Supported PDFs

The writer accepts single-revision PDFs with either a classic cross-reference table or a cross-reference stream, including the default output of `pdf-lib`. It resolves catalog, page, and resource objects stored inside object streams. It uses existing indirect page `/Contents` streams whose sole filter is `/FlateDecode`. Content arrays, shared streams, indirect lengths, and nonzero object generations are supported. It excludes image data, attachments, and metadata from the carrier set. PDFs with only uncompressed page streams have zero capacity.

Cross-reference and object streams can be unfiltered or use a single Flate filter, including PNG row predictors. The writer rebuilds the existing cross-reference stream with updated offsets and preserves the original object-stream bytes. Structural streams never carry message data.

The writer rejects encrypted, signed, linearized, incrementally updated, and hybrid-reference PDFs. PDF.js may still preview these files. Input and output PDFs are limited to 64 MiB. For capacity inspection and embedding, each eligible stream may inflate to 32 MiB, with a combined limit of 64 MiB. Cross-reference streams support up to 250,000 entries. Decoded object streams have a separate combined 64 MiB limit.

## Carrier and encryption

Each encoded byte uses two one-byte DEFLATE stored blocks. Each block emits one existing byte of the public page stream. Four ignored alignment bits carry a message nibble, and the fifth marks the carrier structure. The remaining public bytes are encoded as an ordinary DEFLATE suffix. The encoder checks each replacement by inflating it and comparing every byte with its source. Serialization updates the stream bytes, its existing length entry, and the affected cross-reference offsets. Object identifiers and the page tree are preserved. [DEFLATE stored blocks](https://www.rfc-editor.org/rfc/rfc1951#section-3.2.4)

The version-one envelope spans eligible streams in ascending object-number order. Multi-byte integers are big-endian.

| Field | Bytes |
| --- | ---: |
| Format identifier `PDS1` | 4 |
| UTF-8 plaintext length | 4 |
| Cryptographically random salt | 16 |
| Cryptographically random nonce | 12 |
| AES-256-GCM ciphertext | UTF-8 message length |
| GCM authentication tag | 16 |

Argon2id v1.3 derives a 256-bit key from the exact UTF-8 password and salt, using 64 MiB of memory, three passes, and four lanes. AES-GCM authenticates the 36-byte header as additional data. No password verifier is stored. The GCM tag covers the message and its header. It does not authenticate the surrounding public document. [Argon2 parameter profile](https://www.rfc-editor.org/rfc/rfc9106#section-4)

For each stream, raw capacity is half its decompressed length rounded down. The app subtracts the 52-byte envelope overhead once across all streams. It can report a smaller value to keep the output within the supported file size, including when a new message replaces an older, longer one. Capacity counts UTF-8 bytes, so the number of characters that fit depends on the text.

## Detectability and robustness

The encrypted message stays out of the rendered page. The stored-block pattern, public format identifier, and message length are visible to binary inspection. Each envelope byte takes 12 compressed bytes in the carrier prefix. File size can increase substantially. A PDF optimizer, recompression, printing to PDF, or rewriting the page streams can destroy the message while preserving the visible page.

## Verification

```sh
pnpm test
pnpm lab
```

The test suite checks DEFLATE interoperability with native zlib, exact capacity, byte equality, PDF object preservation, multi-stream recovery, Unicode, wrong passwords, altered ciphertext, and a cryptographic reference vector. A two-page default `pdf-lib` fixture exercises offset-width growth, compressed objects and a message spanning pages. The tests read the cross-reference entries independently and verify that object identities and packed object bytes survive the rewrite. When Poppler's `pdftoppm` is installed, the suite also compares the original and rewritten page rasters byte for byte.

Run `pnpm test:compat` to test the producer fixtures with Poppler installed. The corpus includes Microsoft Word, LibreOffice Writer, Google Chrome print output, and a synthetic image-only scan. Each case checks either message recovery and page pixels or the expected refusal. [Compatibility results and fixture sources](lab/compatibility.md)

The PDF lab measures file growth and recovery time for three payload sizes. It checks whether the marker can be detected before embedding, after embedding, and after ordinary recompression. To use a different PDF, run `pnpm lab path/to/document.pdf`.

### Local C++ exercises

Each file is a standalone program with two small functions and a `main`. Use a C++23 compiler and standard library with `<print>` support. For the capacity exercise, run

```sh
c++ -std=c++23 lab/cpp/image_capacity.cpp -o /tmp/steganolab-capacity
/tmp/steganolab-capacity
```

- [Image capacity](lab/cpp/image_capacity.cpp) takes a width and height in pixels. Enter `800 600` for a fully opaque image. Three bits per pixel give 180,000 bytes. The header and authentication tag use 52 bytes, leaving **179,948 bytes** for a hidden image. A further 3-byte prefix leaves **179,945 UTF-8 bytes** for text. If the image has transparent or partially transparent pixels, the estimate is an upper bound.
- [Text size](lab/cpp/text_size.cpp) measures a line of UTF-8 text and checks whether it fits a byte budget. Enter `Salom 👋` on the first line and `10` on the next. The text fits exactly. The five letters and space use six bytes, and the emoji uses four.
- [Pixel bits](lab/cpp/pixel_bits.cpp) writes a bit into one RGB channel and reads it back. Enter `200 1`. The channel changes from 200 to 201 and the recovered bit is 1.

Run `pnpm test:cpp` to compile all three programs, check the examples, and compare the capacity results with the website.

## Source layout

| Directory | Responsibility |
| --- | --- |
| `src/deflate` | Zlib validation, stored-block encoding, and carrier reading |
| `src/pdf` | Cross-reference tables and streams, packed object resolution, and page stream rewriting |
| `src/crypto` | Envelope format, Argon2id WASM, and Web Crypto AES-GCM |
| `src/steganography` | Capacity, multi-stream placement, extraction, and verification |
| `src/image` | Image capacity, embedding, and byte-exact recovery from RGB channels |
| `src/payload` | Keyed pixel selection, encrypted payload placement, and text/file framing |
| `src/app` | Client-side routing, workspaces, previews, and processing workers |
| `lab` | Size, timing, and structural detectability measurements |
| `lab/cpp` | C++ exercises for image capacity, UTF-8 text size, and pixel bits |
