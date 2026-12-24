#!/usr/bin/env python3
"""Embed the quiz of a PDF slide in a link on the same page, for BigBlueButton's Quick Poll.

    encode_slide.py input.pdf --page N --out output.pdf [--payload other.json]

The payload is encoded, not encrypted: anyone who has the PDF can read the answers.
"""
import argparse
import base64
import hashlib
import json
import re
import subprocess
import sys
import zlib

BASE_URL = "https://example.com/challenge"
MAX_LINK_LENGTH = 1800  # Google's PDF export drops links longer than 2,083 characters
MAX_PARTS = 99
CORRECT_SUFFIX = "__"  # public.poll.quiz.quickPollCorrectAnswerSuffix
OPTION = re.compile(r"^[A-Za-z][.)]\s+(.+)$")

# The defaults of public.poll in BigBlueButton's settings.yml, only used for warnings
MAX_OPTIONS, MAX_QUESTION_LENGTH, MAX_OPTION_LENGTH = 5, 500, 100


class QuizError(Exception):
    pass


def read_page_text(pdf, page):
    command = ["pdftotext", "-layout", "-nopgbrk", "-enc", "UTF-8", "-f", str(page), "-l", str(page), pdf, "-"]
    result = subprocess.run(command, capture_output=True, check=False)
    if result.returncode != 0:
        raise QuizError(f"pdftotext failed: {result.stderr.decode(errors='replace').strip()}")
    return result.stdout.decode("utf-8")


def parse_quiz(text):
    """The payload for the quiz in a slide's text."""
    paragraphs, options, answers = [[]], [], []
    for line in (raw.strip() for raw in text.splitlines()):
        match = OPTION.match(line)
        if match:
            option = match.group(1)
            if option.endswith(CORRECT_SUFFIX):
                option = option[: -len(CORRECT_SUFFIX)].strip()
                answers.append(option)
            options.append(option)
        elif options:
            continue  # as in BigBlueButton, text after the first option is not the question
        elif line:
            paragraphs[-1].append(line)
        elif paragraphs[-1]:
            paragraphs.append([])

    # As in BigBlueButton: the last paragraph with a question mark, or else the last one
    joined = [" ".join(lines) for lines in paragraphs if lines]
    question = next((p for p in reversed(joined) if "?" in p), joined[-1] if joined else "")
    if "?" in question:
        question = question[: question.index("?") + 1]

    if not question:
        raise QuizError("no question found on the page")
    if len(options) < 2:
        raise QuizError(f"found {len(options)} option(s) labelled 'A.' or 'A)', at least 2 are needed")
    if len(answers) != 1:
        raise QuizError(f"found {len(answers)} answers marked with '{CORRECT_SUFFIX}', exactly 1 is needed")
    return [{
        "questionText": question,
        "questionType": "MULTIPLE_CHOICE",
        "questionAnswer": answers[0],
        "questionMetadata": {"options": options},
    }]


def warnings_for(payload):
    """Why BigBlueButton, with its default settings, would skip questions of this payload."""
    if not isinstance(payload, list):
        return ["the payload is not an array"]
    found = []
    for number, entry in enumerate(payload, 1):
        try:
            options = entry["questionMetadata"]["options"]
            problems = [
                (entry["questionType"] != "MULTIPLE_CHOICE", "its type is not MULTIPLE_CHOICE"),
                (not entry["questionText"].strip(), "it has no text"),
                (len(entry["questionText"]) > MAX_QUESTION_LENGTH, f"it is over {MAX_QUESTION_LENGTH} characters"),
                (len(options) < 2, "it has fewer than 2 options"),
                (len(options) > MAX_OPTIONS, f"it has more than {MAX_OPTIONS} options"),
                (any(not o.strip() for o in options), "an option is empty"),
                (len(set(options)) != len(options), "two options are the same"),
                (any(len(o) + 3 > MAX_OPTION_LENGTH for o in options),
                 f"an option with its label is over {MAX_OPTION_LENGTH} characters"),
                (entry["questionAnswer"] not in options, "the answer is not one of the options"),
            ]
        except (KeyError, TypeError, AttributeError):
            problems = [(True, "a field is missing or has the wrong type")]
        found += [f"question {number} will be skipped: {reason}" for failed, reason in problems if failed]
    return found


def make_links(payload):
    data = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    deflate = zlib.compressobj(9, zlib.DEFLATED, -zlib.MAX_WBITS)
    encoded = base64.urlsafe_b64encode(deflate.compress(data) + deflate.flush()).decode("ascii").rstrip("=")
    quiz_id = hashlib.sha256(data).hexdigest()[:8]
    size = MAX_LINK_LENGTH - len(f"{BASE_URL}#v1.z.{quiz_id}.99of99.")
    slices = [encoded[start:start + size] for start in range(0, len(encoded), size)]
    if len(slices) > MAX_PARTS:
        raise QuizError(f"the payload needs {len(slices)} links, at most {MAX_PARTS} are allowed")
    return [f"{BASE_URL}#v1.z.{quiz_id}.{n}of{len(slices)}.{part}" for n, part in enumerate(slices, 1)]


def add_links(source, page, links, destination):
    from pypdf import PdfWriter
    from pypdf.generic import (
        ArrayObject, DictionaryObject, NameObject, NumberObject, TextStringObject,
    )

    writer = PdfWriter(clone_from=source)
    target = writer.pages[page - 1]
    left, bottom = (float(value) for value in target.mediabox.lower_left)
    annotations = target.get("/Annots")
    annotations = ArrayObject(annotations.get_object()) if annotations is not None else ArrayObject()
    for index, link in enumerate(links):
        # No border and no appearance: the page looks the same
        x = left + 12 * index
        annotations.append(writer._add_object(DictionaryObject({
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/Subtype"): NameObject("/Link"),
            NameObject("/Rect"): ArrayObject(
                NumberObject(round(value)) for value in (x, bottom, x + 10, bottom + 10)),
            NameObject("/Border"): ArrayObject([NumberObject(0)] * 3),
            NameObject("/A"): DictionaryObject({
                NameObject("/S"): NameObject("/URI"),
                NameObject("/URI"): TextStringObject(link),
            }),
        })))
    target[NameObject("/Annots")] = annotations
    writer.write(destination)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("input")
    parser.add_argument("--page", type=int, required=True, help="page number, from 1")
    parser.add_argument("--out", required=True)
    parser.add_argument("--payload", help="JSON file to embed instead of the slide's own quiz")
    args = parser.parse_args()
    try:
        if args.page < 1:
            raise QuizError("--page starts at 1")
        text = read_page_text(args.input, args.page)
        if args.payload:
            with open(args.payload, encoding="utf-8") as file:
                payload = json.load(file)
        else:
            payload = parse_quiz(text)
        links = make_links(payload)
        add_links(args.input, args.page, links, args.out)
    except (QuizError, OSError, ValueError, IndexError) as error:
        sys.exit(f"error: {error}")
    for warning in warnings_for(payload):
        print(f"warning: {warning}", file=sys.stderr)
    print(f"{args.out}: {len(payload)} question(s) in {len(links)} link(s) on page {args.page}")


if __name__ == "__main__":
    main()
