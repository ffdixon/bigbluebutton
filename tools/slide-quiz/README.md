# slide-quiz

Test tool that embeds a multiple-choice quiz in a link of a PDF slide. With
`extractPresentationLinks=true` in bbb-web, Quick Poll offers that quiz instead of the one in the
slide's text. It needs `pdftotext` (poppler-utils) and Python 3.9 or later.

```sh
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python encode_slide.py input.pdf --page 2 --out output.pdf
.venv/bin/python encode_slide.py input.pdf --page 3 --out output.pdf --payload other.json
```

Without `--payload`, the slide needs a question, two or more options labelled `A.` or `A)`, and one
option marked as correct with `__` at the end. The page looks the same afterwards, so that mark
stays visible on the slide.

The payload is encoded, not secret: anyone who can download the PDF can read the answers.
