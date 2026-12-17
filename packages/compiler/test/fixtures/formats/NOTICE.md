# Real sample files (K14)

Files written by the programs that make them in the wild, used to test that XO reads each format. Each is kept unchanged from
its source.

| Folder  | Files                                                                                                                                                   | Written by                                                                                                             | From                                                                                                    | Licence                      |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ---------------------------- |
| `msg/`  | `test1.msg`, `attachmentFiles.msg`, `msgInMsg.msg`, `nonUnicodeCP932.msg`, `attachAndInline.msg`, `longerFat.msg`                                       | Microsoft Outlook                                                                                                      | [HiraokaHyperTools/msgreader](https://github.com/HiraokaHyperTools/msgreader) `test/`, commit `3ac08a0` | Apache-2.0                   |
| `tnef/` | `two-files.tnef`, `unicode-mapi-attr-name.tnef`, `attachments.tnef`, `badchecksum.tnef`, `body.tnef`                                                    | Microsoft Outlook and Exchange (`winmail.dat`)                                                                         | [Teamwork/tnef](https://github.com/Teamwork/tnef) `testdata/`, commit `7deabcc`                         | MIT                          |
| `xlsb/` | `Simple.xlsb` (Excel 2007), `testVarious.xlsb`, `date.xlsb`, `51519.xlsb`, `bug66682.xlsb` (Excel 2016), `protected_passtika.xlsb` (encrypted by Excel) | Microsoft Excel (`docProps/app.xml` says so)                                                                           | [apache/poi](https://github.com/apache/poi) `test-data/spreadsheet/`, commit `8e751e8`                  | Apache-2.0                   |
| `heic/` | `zPug_3.heic`                                                                                                                                           | libheif                                                                                                                | [bigcat88/pillow_heif](https://github.com/bigcat88/pillow_heif) `tests/images/heif/`, commit `43c45d4`  | BSD-3-Clause                 |
| `heic/` | `delivery-note.heic`                                                                                                                                    | libheif 1.23.7 with the x265 HEVC encoder (HEVC Main profile, as a phone writes), from a picture of five lines of text | made for this test set                                                                                  | Apache-2.0 (this repository) |

The values the tests expect were checked against a second, independent reader where one exists: `pyxlsb` for the workbooks (it
agrees on every value, and fails on `Simple.xlsb` as XO did before K14), msgreader's own expected output for the messages, and
Teamwork/tnef's expected attachment names for the TNEF streams.

Not covered by a real file here: an iPhone photo saved as a grid of tiles (libheif decodes grids; no permissively licensed one was
found), and Google Slides and Forms, which are read through Google's APIs (their tests use Google's documented answers).
