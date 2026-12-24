"""Run with: python -m unittest (in this folder)"""
import base64
import json
import unittest
import zlib

import encode_slide as e

SLIDE = """
   Astronomy 101

   Which planet is closest
   to the Sun? Choose one.

   A. Venus
   B) Mercury__
   C. Mars
   page 3
"""


def decode(links):
    data = "".join(link.rsplit(".", 1)[1] for link in links)
    return json.loads(zlib.decompress(base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)), -15))


class EncodeSlideTest(unittest.TestCase):
    def test_reads_the_quiz(self):
        self.assertEqual(e.parse_quiz(SLIDE), [{
            "questionText": "Which planet is closest to the Sun?",
            "questionType": "MULTIPLE_CHOICE",
            "questionAnswer": "Mercury",
            "questionMetadata": {"options": ["Venus", "Mercury", "Mars"]},
        }])

    def test_rejects_an_incomplete_quiz(self):
        for text, reason in [
            ("A. x\nB. y__", "no question"), ("Why?\nA. x__", "1 option"),
            ("Why?\nA. x\nB. y", "0 answers"), ("Why?\nA. x__\nB. y__", "2 answers"), ("", "no question"),
        ]:
            with self.subTest(text), self.assertRaisesRegex(e.QuizError, reason):
                e.parse_quiz(text)

    def test_splits_long_payloads(self):
        import random
        noise = "".join(random.Random(1).choices("abcdefghijklmnopqrstuvwxyz0123456789", k=6000))
        links = e.make_links([noise])
        self.assertGreater(len(links), 1)
        self.assertTrue(all(len(link) <= 1800 for link in links))
        self.assertEqual(decode(links), [noise])

    def test_warns_about_questions_that_would_be_skipped(self):
        quiz = e.parse_quiz(SLIDE)
        self.assertEqual(e.warnings_for(quiz), [])
        quiz[0]["questionMetadata"]["options"] += ["d", "e", "f"]
        self.assertIn("more than 5", e.warnings_for(quiz)[0])
        self.assertEqual(len(e.warnings_for([{}, 1])), 2)


if __name__ == "__main__":
    unittest.main()
