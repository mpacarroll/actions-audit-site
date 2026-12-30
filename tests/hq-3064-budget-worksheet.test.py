"""python3 tests/hq-3064-budget-worksheet.test.py  (needs openpyxl)

Works the example out again here, without the spreadsheet, and compares it with
the numbers saved in the file and the ones printed on the page.
"""
import math
import pathlib
import re
import unittest

from openpyxl import load_workbook

ROOT = pathlib.Path(__file__).resolve().parent.parent
FILE = ROOT / "downloads" / "ci-budget-worksheet.xlsx"
PAGE = re.sub(r"<[^>]+>", " ", (ROOT / "ci-budget-worksheet" / "index.html").read_text())
RATES = {"Linux 1-core": 0.002, "Linux 2-core": 0.006, "Linux 2-core arm64": 0.005, "Windows 2-core": 0.010, "macOS": 0.062}


class Worksheet(unittest.TestCase):
    def setUp(self):
        self.shown, self.formulas = load_workbook(FILE, data_only=True), load_workbook(FILE)

    def labels(self, name):
        return {r[0]: r[1] for r in self.shown[name].iter_rows(min_row=21, max_col=2, values_only=True) if r[0]}

    def test_the_example_adds_up_and_the_page_says_the_same(self):
        rows = [r for r in self.shown["Example"].iter_rows(min_row=5, max_row=19, max_col=8, values_only=True) if r[0]]
        self.assertEqual(len(rows), 6)
        total = 0
        for name, runner, runs, jobs, minutes, billed, cost, _ in rows:
            want = runs * jobs * math.ceil(minutes)
            self.assertAlmostEqual(billed, want)
            self.assertAlmostEqual(cost, want * RATES[runner])
            self.assertRegex(PAGE, rf"{re.escape(name)}\s+{runner}\s+{want:,}\s+\${want * RATES[runner]:,.2f}\s")
            total += cost
        got = self.labels("Example")
        self.assertAlmostEqual(got["Expected bill this month"], total - 18)
        self.assertAlmostEqual(got["Expected bill in three months"], total * 1.1 - 18)
        self.assertAlmostEqual(got["Left in the budget in three months"], 450 - (total * 1.1 - 18))
        self.assertEqual(got["Costliest workflow"], "ios-build.yml")
        for amount in (total, total - 18, total * 1.1 - 18, total * 1.1 - 18 - 450, 178.56 * 0.2):
            self.assertIn(f"${amount:,.2f}", PAGE)
        self.assertIn(f"{590 / (178.56 * 0.2):.1f} months", PAGE)

    def test_the_blank_sheet_is_blank_and_shows_no_error(self):
        ws = self.shown["Budget"]
        for row in ws.iter_rows(min_row=5, max_row=19, max_col=5, values_only=True):
            self.assertEqual(set(row), {None})
        for sheet in self.shown:
            for row in sheet.iter_rows(values_only=True):
                self.assertFalse([v for v in row if isinstance(v, str) and v.startswith("#")], sheet.title)
        self.assertEqual(self.labels("Budget")["Expected bill this month"], 0)

    def test_the_results_are_formulas_and_the_prices_are_githubs(self):
        for name in ("Budget", "Example"):
            for r in range(5, 20):
                for col in "FGH":
                    self.assertTrue(str(self.formulas[name][f"{col}{r}"].value).startswith("="))
        prices = {r[0]: r[1] for r in self.shown["Prices"].iter_rows(min_row=5, max_row=9, max_col=2, values_only=True)}
        self.assertEqual(prices, RATES)

    def test_larger_runners_can_use_the_included_amount(self):
        # GitHub's billing page: on Team and Enterprise Cloud their cost can draw from it.
        note = " ".join(self.shown["Prices"][c].value for c in ("A18", "A19"))
        self.assertIn("can use the included amount", note)
        self.assertNotIn("never", note)

    def test_the_example_is_called_invented(self):
        self.assertIn("does not exist", self.shown["Example"]["A2"].value)
        self.assertIn("This team does not exist, and every number is invented", PAGE)

    def test_plain_punctuation(self):
        for sheet in self.shown:
            for row in sheet.iter_rows(values_only=True):
                for v in row:
                    self.assertNotRegex(str(v), "[\u2013\u2014\u2018\u2019\u201c\u201d!]")


if __name__ == "__main__":
    unittest.main()
