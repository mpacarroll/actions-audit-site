"""Builds downloads/ci-budget-worksheet.xlsx.

    python3 tests/make-budget-worksheet.py

Needs openpyxl, and LibreOffice to work the formulas out, so that a preview
that does not calculate still shows numbers. The site itself has no build
step: commit the file this writes. The prices are GitHub's, read on the date
in READ_ON from docs.github.com. Every number in the example is made up.
"""
import pathlib
import subprocess
import tempfile

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

READ_ON = "December 30, 2026"
SITE = "https://mpacarroll.github.io/actions-audit-site/"
OUT = pathlib.Path(__file__).resolve().parent.parent / "downloads" / "ci-budget-worksheet.xlsx"

RUNNERS = [
    ("Linux 1-core", 0.002),
    ("Linux 2-core", 0.006),
    ("Linux 2-core arm64", 0.005),
    ("Windows 2-core", 0.010),
    ("macOS", 0.062),
]
PLANS = [("GitHub Free", 12), ("GitHub Pro", 18), ("GitHub Team", 18), ("GitHub Enterprise Cloud", 300)]
ROWS = 15  # workflow lines on each sheet

# Made up. Workflow, runner, runs a month, jobs in each run, minutes in each job.
EXAMPLE = [
    ("ci.yml", "Linux 2-core", 900, 4, 6.5),
    ("e2e.yml", "Linux 2-core", 600, 3, 11.2),
    ("ios-build.yml", "macOS", 160, 1, 17.4),
    ("windows-tests.yml", "Windows 2-core", 200, 1, 8.1),
    ("nightly.yml", "Linux 2-core", 30, 2, 24.0),
    ("lint.yml", "Linux 2-core", 900, 3, 0.3),
]
EXAMPLE_PLAN, EXAMPLE_GROWTH, EXAMPLE_BUDGET = "GitHub Team", 0.10, 450

INK, PAPER, RULE = "1B1F24", "F3F5F7", "C9CFD6"
INPUT = PatternFill("solid", fgColor="FFF7DB")
HEAD = PatternFill("solid", fgColor=INK)
BAND = PatternFill("solid", fgColor=PAPER)
LINE = Border(bottom=Side(style="thin", color=RULE))
USD, INT, PCT = '"$"#,##0.00', "#,##0", "0%"


def put(ws, cell, value, *, bold=False, size=11, fill=None, fmt=None, color=INK, wrap=False, right=False):
    c = ws[cell]
    c.value = value
    c.font = Font(name="Arial", bold=bold, size=size, color=color)
    if fill:
        c.fill = fill
    if fmt:
        c.number_format = fmt
    c.alignment = Alignment(wrap_text=wrap, vertical="top" if wrap else "center", horizontal="right" if right else None)
    return c


def header(ws, row, names):
    for col, name in zip("ABCDEFGH", names):
        put(ws, f"{col}{row}", name, bold=True, fill=HEAD, color="FFFFFF", wrap=True, right=col not in "AB")
    ws.row_dimensions[row].height = 48


def budget_sheet(wb, title, heading, note, lines, plan, growth, budget):
    ws = wb.create_sheet(title)
    ws.sheet_view.showGridLines = False
    for col, width in zip("ABCDEFGH", (40, 22, 13, 13, 15, 15, 14, 13)):
        ws.column_dimensions[col].width = width
    put(ws, "A1", heading, bold=True, size=16)
    put(ws, "A2", note, wrap=True)
    ws.merge_cells("A2:H2")
    ws.row_dimensions[2].height = 48

    first, last = 5, 4 + ROWS
    header(ws, 4, ["Workflow file", "Runner", "Runs a month", "Jobs in each run", "Minutes in each job",
                   "Billed minutes", "Cost a month", "Share"])
    for i in range(ROWS):
        r = first + i
        line = lines[i] if i < len(lines) else (None,) * 5
        for col, value in zip("ABCDE", line):
            c = put(ws, f"{col}{r}", value, fill=INPUT, right=col not in "AB",
                    fmt={"C": INT, "D": INT, "E": "0.0"}.get(col))
            c.border = LINE
        put(ws, f"F{r}", f'=IF(COUNT(C{r}:E{r})=3,C{r}*D{r}*ROUNDUP(E{r},0),0)', fmt=INT, right=True).border = LINE
        put(ws, f"G{r}", f'=IF(F{r}=0,0,IF(B{r}="",NA(),F{r}*VLOOKUP(B{r},Prices!$A$5:$B${4 + len(RUNNERS)},2,FALSE)))',
            fmt=USD, right=True).border = LINE
        put(ws, f"H{r}", f"=IF(SUM($G${first}:$G${last})=0,0,G{r}/SUM($G${first}:$G${last}))", fmt=PCT, right=True).border = LINE

    runner = DataValidation(type="list", formula1=f"Prices!$A$5:$A${4 + len(RUNNERS)}", allow_blank=True)
    runner.error, runner.showErrorMessage = "Pick a runner from the list, or add its price on the Prices sheet.", True
    number = DataValidation(type="decimal", operator="greaterThanOrEqual", formula1="0", allow_blank=True)
    number.error, number.showErrorMessage = "Enter a number, zero or more.", True
    plans = DataValidation(type="list", formula1=f"Prices!$A$13:$A${12 + len(PLANS)}", allow_blank=False)
    plans.showErrorMessage = True
    for dv in (runner, number, plans):
        ws.add_data_validation(dv)
    runner.add(f"B{first}:B{last}")
    number.add(f"C{first}:E{last}")

    r = last + 2
    put(ws, f"A{r}", "The month", bold=True, size=13)
    rows = [
        ("Your GitHub plan", plan, None, True),
        ("All minutes at list price", f"=SUM(G{first}:G{last})", USD, False),
        ("Included in the plan", f"=VLOOKUP(B{r + 1},Prices!$A$13:$B${12 + len(PLANS)},2,FALSE)", USD, False),
        ("Expected bill this month", f"=MAX(0,B{r + 2}-B{r + 3})", USD, False),
        ("Growth you expect in three months", growth, PCT, True),
        ("Expected bill in three months", f"=MAX(0,B{r + 2}*(1+B{r + 5})-B{r + 3})", USD, False),
        ("Your monthly budget", budget, USD, True),
        ("Left in the budget in three months", f'=IF(B{r + 7}="","Enter a budget",B{r + 7}-B{r + 6})', USD + ';[Red]-"$"#,##0.00', False),
        ("Warn someone when spending reaches", f'=IF(B{r + 7}="","Enter a budget",B{r + 7}*0.75)', USD, False),
        ("Minutes lost to rounding up", f"=SUM(F{first}:F{last})-SUMPRODUCT(C{first}:C{last},D{first}:D{last},E{first}:E{last})", INT, False),
        ("Costliest workflow", f'=IF(B{r + 2}=0,"Fill in the yellow cells",INDEX(A{first}:A{last},MATCH(MAX(G{first}:G{last}),G{first}:G{last},0)))', None, False),
        ("Its share of the cost", f"=MAX(H{first}:H{last})", PCT, False),
    ]
    for i, (label, value, fmt, is_input) in enumerate(rows, 1):
        put(ws, f"A{r + i}", label, bold=i in (4, 6)).border = LINE
        put(ws, f"B{r + i}", value, fmt=fmt, right=True, bold=i in (4, 6), fill=INPUT if is_input else BAND).border = LINE
    plans.add(f"B{r + 1}")

    put(ws, f"D{r}", "If you change something", bold=True, size=13)
    put(ws, f"D{r + 1}", "Pick a guess you can defend. These are your estimates, not a forecast.", wrap=True)
    ws.merge_cells(f"D{r + 1}:H{r + 1}")
    ws.row_dimensions[r + 1].height = 30
    put(ws, f"D{r + 2}", "Cut you think is possible in the costliest workflow")
    put(ws, f"H{r + 2}", 0.2 if lines else None, fmt=PCT, fill=INPUT, right=True)
    put(ws, f"D{r + 3}", "Saved a month, at most what you pay")
    put(ws, f"H{r + 3}", f"=MIN(B{r + 4},MAX(G{first}:G{last})*H{r + 2})", fmt=USD, fill=BAND, right=True)
    put(ws, f"D{r + 4}", "One-time cost of the work, in dollars")
    put(ws, f"H{r + 4}", 590 if lines else None, fmt=USD, fill=INPUT, right=True)
    put(ws, f"D{r + 5}", "Months until it pays for itself")
    put(ws, f"H{r + 5}", f'=IF(OR(H{r + 3}=0,H{r + 4}=""),"No answer yet",H{r + 4}/H{r + 3})', fmt="0.0", fill=BAND, right=True)
    ws.freeze_panes = "A5"
    ws.page_setup.orientation, ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = "landscape", 1, 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    return ws


def text_sheet(wb, title, heading, lines):
    ws = wb.create_sheet(title)
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width = 100
    put(ws, "A1", heading, bold=True, size=16)
    for i, line in enumerate(lines, 3):
        put(ws, f"A{i}", line, wrap=True)
        ws.row_dimensions[i].height = 16 * (1 + len(line) // 95) + 4
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    return ws


def prices_sheet(wb):
    ws = wb.create_sheet("Prices")
    ws.sheet_view.showGridLines = False
    ws.column_dimensions["A"].width, ws.column_dimensions["B"].width = 34, 26
    put(ws, "A1", "GitHub's prices", bold=True, size=16)
    put(ws, "A2", f"Read on docs.github.com on {READ_ON}. Check them before you plan a year.")
    header(ws, 4, ["Runner", "Dollars a minute"])
    for i, (name, price) in enumerate(RUNNERS, 5):
        put(ws, f"A{i}", name).border = LINE
        put(ws, f"B{i}", price, fmt='"$"0.000', right=True, fill=INPUT).border = LINE
    header(ws, 12, ["Plan", "Included each month, dollars"])
    for i, (name, amount) in enumerate(PLANS, 13):
        put(ws, f"A{i}", name).border = LINE
        put(ws, f"B{i}", amount, fmt=USD, right=True, fill=INPUT).border = LINE
    put(ws, "A18", "Public repositories do not pay for standard runners, but do pay for larger ones, which need GitHub Team or Enterprise Cloud.")
    put(ws, "A19", "In a private repository, a larger runner's cost can use the included amount.")
    put(ws, "A20", "docs.github.com/en/billing/reference/actions-runner-pricing")
    put(ws, "A21", "docs.github.com/en/billing/concepts/product-billing/github-actions")
    ws.page_setup.fitToWidth, ws.page_setup.fitToHeight = 1, 1
    ws.sheet_properties.pageSetUpPr.fitToPage = True


def main():
    wb = Workbook()
    wb.remove(wb.active)
    text_sheet(wb, "Start here", "CI budget worksheet for GitHub Actions", [
        "Plan a month of GitHub Actions spending for one repository or one team, workflow by workflow.",
        "1. Open the Example sheet to see a finished one. The team and every number on it are made up.",
        "2. Go to the Budget sheet and fill in the yellow cells. Everything else works itself out.",
        "3. Runs a month: open the workflow in the Actions tab and count last month's runs, or total them in your usage report.",
        "4. Jobs in each run: count every job, and every combination in a matrix. Each is billed on its own.",
        "5. Minutes in each job: a typical job, in minutes. GitHub rounds each job up to a whole minute, and so does this sheet.",
        "6. Pick your plan, the growth you expect and your budget.",
        "What it leaves out: storage for artifacts, caches and packages, larger runners, taxes and any discount. Your real bill can differ, so compare it with your usage report once a month.",
        "A budget on GitHub only stops spending if you tick Stop usage when budget limit is reached. Without it, you get an email and the jobs keep running.",
        "Several teams wrote on GitHub Community in November and December 2026 that hosted jobs stopped at about $1,000 in a month, with a higher budget set. We found no such limit in GitHub's documentation. If your expected bill is near it, ask GitHub Support first.",
        f"Prices were read on GitHub's own pages on {READ_ON}. If GitHub changes one, edit it on the Prices sheet.",
        f"Free from Actions Audit, a service of MC AI Studio LLC. Not affiliated with GitHub. {SITE}ci-budget-worksheet/",
    ])
    budget_sheet(wb, "Budget", "Your budget",
                 "Fill in the yellow cells. One line for each workflow. If a workflow uses two kinds of runner, give each its own line.",
                 [], "GitHub Free", 0, None)
    budget_sheet(wb, "Example", "Example: a made-up team",
                 "This team does not exist and every number here is invented, to show how the sheet works. It is not a customer and not a typical result.",
                 EXAMPLE, EXAMPLE_PLAN, EXAMPLE_GROWTH, EXAMPLE_BUDGET)
    prices_sheet(wb)
    wb.properties.creator = "MC AI Studio LLC"
    wb.properties.title = "CI budget worksheet for GitHub Actions"
    OUT.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        raw = pathlib.Path(tmp) / "raw" / OUT.name
        raw.parent.mkdir()
        wb.save(raw)
        subprocess.run(["soffice", "--headless", "--convert-to", "xlsx:Calc MS Excel 2007 XML", "--outdir", tmp, str(raw)],
                       check=True, capture_output=True)
        OUT.write_bytes((pathlib.Path(tmp) / OUT.name).read_bytes())


if __name__ == "__main__":
    main()
