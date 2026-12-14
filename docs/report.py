"""Build the report and its standalone ERD from the recorded run. Requires reportlab."""
import json
from pathlib import Path
from reportlab.lib.pagesizes import A4
from reportlab.lib.colors import HexColor
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "output/pdf"
OUT.mkdir(parents=True, exist_ok=True)
RESULTS = ROOT / "results/recorded"
load, fail = (json.loads((RESULTS / f"{name}.json").read_text()) for name in ("load", "failover"))
steady = load["phases"][0]
before, cut, down, up = fail["phases"]
assert "# pass 16" in (RESULTS / "tests.tap").read_text()
assert sum(p["errors"] for p in [steady, *fail["phases"]]) == 0
assert steady["successful"] == 600 and down["successful"] == 120
assert fail["fixture"]["receipts"] == 360 and load["workers"] == fail["workers"] == 12
W, H = A4
L, R = 43, W-43
CW = R-L
navy, ink, slate = "#102D43", "#183C52", "#496375"
teal, pale, gray = "#00756C", "#E3F5F0", "#F1F5F7"
line, white, amber, sand = "#D2DFE4", "#FFFFFF", "#A24D1C", "#FEF1E6"
blue, gold = "#4067A2", "#D88A39"
normal, bold, mono = "Helvetica", "Helvetica-Bold", "Courier"
repo = "https://github.com/ahmedsameh909/Dist_project"


def label(x, y, s, size=10, font=normal, color=ink, align="left"):
    s = str(s)
    width = stringWidth(s, font, size)
    start = x - (width if align == "right" else width/2 if align == "center" else 0)
    assert start >= 0 and start + width <= W and 0 < y < H, s
    c.setFillColor(HexColor(color))
    c.setFont(font, size)
    c.drawString(start, H-y, s)


def rect(x, y, w, h, bg, edge=None, radius=0):
    c.setFillColor(HexColor(bg))
    c.setStrokeColor(HexColor(edge or bg))
    c.setLineWidth(.75)
    c.roundRect(x, H-y-h, w, h, radius, stroke=bool(edge), fill=1)


def rule(x, y, x2, y2, color=line, weight=.8):
    c.setStrokeColor(HexColor(color))
    c.setLineWidth(weight)
    c.line(x, H-y, x2, H-y2)


def para(x, y, s, width=CW, size=11, leading=16, color=ink, font=normal):
    words = s.split()
    row = ""
    for word in words:
        candidate = (row + " " + word).strip()
        if stringWidth(candidate, font, size) > width:
            label(x, y, row, size, font, color)
            y += leading
            row = word
        else:
            row = candidate
    if row:
        label(x, y, row, size, font, color)
    return y


def link(x, y, title, target, size=10):
    label(x, y, title, size, bold, teal)
    w = stringWidth(title, bold, size)
    rule(x, y+2, x+w, y+2, teal, .45)
    c.linkURL(target, (x, H-y-3, x+w, H-y+size), relative=0, thickness=0)


def heading(y, title):
    label(L, y, title, 16, bold, navy)


def kicker(x, y, title, color=teal):
    label(x, y, title.upper(), 8.6, bold, color)


def header(section, page=None):
    # Opposing arrows form the transfer mark.
    for y, a, b in [(35, L, L+20), (43, L+20, L)]:
        rule(a, y, b, y, teal, 2.2)
        for dy in [-4, 4]:
            rule(b, y, b + (a-b)*.23, y+dy, teal, 2.2)
    label(L+31, 44, "RELAY BANK", 12, bold, navy)
    label(R, 43, section.upper(), 9, bold, slate, "right")
    rule(L, 62, R, 62)
    rule(L, 791, R, 791)
    label(L, 810, "Alexandria University   /   Distributed Database Systems   /   Fall 2026", 9, normal, slate)
    label(R, 810, f"{page:02d}   /   06" if page else "ERD   /   2026", 9, bold, teal, "right")


def page_start(num, section, title, lead):
    header(section, num)
    label(L, 108, title, 27, bold, navy)
    end = para(L, 136, lead, size=11.5, leading=16, color=slate)
    assert end <= 168, title


def table(y, headers, rows, widths, right=(), step=29, focus=None):
    assert abs(sum(widths)-CW) < .1
    for i, data in enumerate([headers] + rows):
        top = y+i*step
        bg = navy if not i else (pale if i == focus else gray if i % 2 else white)
        rect(L, top, CW, step, bg)
        x = L
        for j, (cell, w) in enumerate(zip(data, widths)):
            style = bold if not i or j == 0 or i == focus else normal
            size = 9 if not i else 10
            assert stringWidth(str(cell), style, size) <= w-13, cell
            align = "right" if j in right else "left"
            label(x+w-8 if j in right else x+8, top+step/2+3.5, cell, size,
                  style, white if i == 0 else ink, align)
            x += w
    rule(L, y+step*(len(rows)+1), R, y+step*(len(rows)+1))


def summary():
    header("Distributed Database Systems    /    Final project", 1)
    kicker(L, 104, "Faculty of Computers and Data Sciences     /     14 December 2026")
    label(L-1, 157, "Relay Bank", 45, bold, navy)
    label(L, 189, "Bank transfers on three CockroachDB nodes", 21, normal, teal)
    para(L, 222, "Can a payment survive a database outage without being charged twice? This project uses one durable receipt per transfer and tests it under concurrent writes, repeated requests and the abrupt loss of a node.", size=12, leading=18)
    rule(L, 284, R, 284)
    for x, value, detail in [(L, "960", "transfers across two runs"),
                             (L+179, "120", "while db2 was offline"),
                             (L+354, "0", "balance mismatches")]:
        label(x, 324, value, 29, bold, teal)
        label(x, 344, detail, 10.4, normal, slate)
    rule(L, 364, R, 364)
    heading(400, "Request path")
    rect(L, 420, 120, 56, gray, line, 5)
    label(L+60, 443, "HTTP client", 12, bold, navy, "center")
    label(L+60, 460, "UUID per send", 9.6, normal, slate, "center")
    rule(L+120, 448, L+163, 448, teal, 1.7)
    for dy in [-4, 4]:
        rule(L+157, 448+dy, L+163, 448, teal, 1.7)
    rect(L+165, 420, CW-165, 56, navy, None, 5)
    label(L+181, 443, "Node.js REST API", 13, bold, white)
    label(L+181, 460, "Validate  /  pick a healthy pool  /  retry the transaction", 10, normal, white)
    rule(L+335, 476, L+335, 501, teal, 1.4)
    rule(L+77, 501, R-77, 501, teal, 1.4)
    for i, x in enumerate([L, L+178, R-154]):
        rule(x+77, 501, x+77, 522, teal, 1.4)
        rect(x, 522, 154, 61, pale, None, 5)
        label(x+77, 547, f"db{i+1}   /   {27257+i}", 12, bold, navy, "center")
        label(x+77, 566, f"SQL gateway + store {i+1}", 9.6, normal, teal, "center")
    label(L, 604, "Three voting replicas per application range. Any two voters can form a majority. [1]", 10, normal, slate)
    heading(646, "What the experiment showed")
    para(L, 670, f"All 960 requests produced matching receipts. During the interruption, the slowest response took {cut['max_ms']/1000:.2f} seconds. Once db2 was confirmed offline, db1 and db3 processed all 120 additional transfers. Each group of test accounts retained its full EGP 480,000.", size=11.3, leading=17)
    link(L, 757, "Project repository on GitHub", repo, 10.5)
    label(R, 757, "CockroachDB v23.1.30   /   Node.js " + load["node"], 9.5, normal, slate, "right")
    c.showPage()


def entity(x, y, title, fields, view=False):
    w = 216
    rect(x, y, w, 33+len(fields)*22+7, white, line, 4)
    rect(x, y, w, 33, teal if view else navy, None, 3)
    label(x+11, y+21, title, 12.5, bold, white)
    label(x+w-10, y+20, "VIEW" if view else "TABLE", 8, bold, white, "right")
    for i, (key, name, typ) in enumerate(fields):
        yy = y+49+i*22
        if i:
            rule(x+8, yy-15, x+w-8, yy-15, line, .4)
        label(x+9, yy, key, 8.5, bold, teal)
        label(x+32, yy, name, 9.7, mono, ink)
        label(x+w-9, yy, typ, 8.3, normal, slate, "right")


def erd(standalone=False):
    page_start(None if standalone else 2, "Data model   /   db/schema.sql", "Entity relationship diagram",
               "Each account belongs to one customer. A transfer names two distinct accounts. The postings view exposes the two signed entries for each committed transfer.")
    a, b = L, R-216
    entity(a, 184, "customers", [("PK", "id", "UUID"), ("", "full_name", "STRING(100)"),
        ("UQ", "email", "STRING(254)"), ("", "created_at", "TIMESTAMPTZ")])
    entity(b, 184, "accounts", [("PK", "id", "UUID"), ("FK", "customer_id", "UUID"),
        ("", "opening_cents", "INT8"), ("", "balance_cents", "INT8"), ("", "created_at", "TIMESTAMPTZ")])
    entity(b, 431, "transfers", [("PK", "request_id", "UUID"), ("FK", "from_account", "UUID"),
        ("FK", "to_account", "UUID"), ("", "amount_cents", "INT8"), ("", "created_at", "TIMESTAMPTZ")])
    entity(a, 431, "postings", [("", "request_id", "UUID"), ("", "account_id", "UUID"), ("", "delta_cents", "INT8")], True)
    # Role-specific cardinalities, read from parent to child.
    mid = W/2
    rule(a+216, 250, b, 250, teal, 1.25)
    label(a+222, 243, "1", 9, bold, teal)
    label(b-6, 243, "0..*", 9, bold, teal, "right")
    label(mid, 266, "owns", 9, bold, slate, "center")
    for dx, role in [(50, "sends"), (166, "receives")]:
        x = b+dx
        rule(x, 334, x, 431, teal, 1.25)
        rect(x-30, 374, 60, 17, pale)
        label(x, 386, role, 9, bold, teal, "center")
        label(x+6, 349, "1", 9, bold, teal)
        label(x+6, 423, "0..*", 9, bold, teal)
    c.setDash([3, 2])
    rule(a+216, 487, b, 487, slate, 1)
    c.setDash([])
    label(a+223, 481, "2", 9, bold, teal)
    label(b-7, 481, "1", 9, bold, teal, "right")
    label(mid, 503, "derived", 9, bold, slate, "center")
    kicker(a, 347, "Notation")
    label(a, 368, "PK   Primary key       FK   Foreign key", 9.6, normal, slate)
    label(a, 386, "UQ   Unique             0..*   Zero or more", 9.6, normal, slate)
    label(a, 404, "Every stored column is required.", 9.6, normal, slate)
    heading(621, "Integrity and distribution")
    para(L, 646, "Amounts are integer piastres, with 100 units per EGP. The database rejects negative balances, transfers to the same account and amounts outside 1 to 1,000,000,000. A rollback removes the receipt and both balance changes together.", size=10.8)
    para(L, 710, "Random UUIDs avoid an increasing primary key at the edge of an index. The sender and recipient indexes start with the account ID, then sort by time. Requests that share a busy account still compete for its balance row.", size=10.8)
    c.showPage()


def protocol():
    page_start(3, "Transaction design   /   src/bank.mjs", "One receipt per transfer",
               "A client chooses a random UUID before sending a payment and keeps it across all retries. The server stores that UUID as the primary key of the receipt.")
    rect(L, 183, CW, 98, navy, None, 5)
    label(L+15, 206, "POST /transfers", 12, bold, white)
    label(R-15, 206, "Content-Type: application/json", 9.5, mono, white, "right")
    label(L+15, 229, "Idempotency-Key: 8ba04068-e7b4-4e42-bb2f-9cc86571021a", 10.5, mono, white)
    label(L+15, 252, "Mona sends Youssef EGP 2.50. The JSON field amount_cents is 250.", 10.6, normal, white)
    for i, (title, text) in enumerate([
        ("Validate the request", "Check the key, both account UUIDs and the integer amount. Reject a self-transfer before opening a transaction."),
        ("Claim the key", "Insert the receipt inside a serializable transaction. A matching existing receipt returns HTTP 200. A different payload under the same key returns 409."),
        ("Lock and update both accounts", "Read the two rows in ID order with FOR UPDATE. If there are enough funds, subtract 250 from Mona and add 250 to Youssef in one UPDATE."),
        ("Commit, then reply", "Return HTTP 201 after commit. Insufficient funds return 422 and roll back the receipt. A replay checks the receipt before checking funds again.")
    ]):
        y = 321+i*72
        label(L, y, f"0{i+1}", 13, bold, teal)
        label(L+36, y, title, 12.5, bold, navy)
        last = para(L+36, y+19, text, CW-36, 10.7, 14.5)
        assert last <= y+51
    heading(620, "How failed attempts are handled")
    para(L, 643, "The driver holds one connection for the whole transaction. On SQLSTATE 40001 the application rolls back and retries all statements. A lost connection or an uncertain result (40003) triggers a fresh attempt with the same UUID. [2, 3, 4]", size=10.7, leading=15)
    para(L, 707, "The retry loop releases the client before a randomized delay, capped at one second. A failed gateway gets a two-second cooldown. After ten attempts the API returns 503. The caller can look up the receipt or retry with the original key.", size=10.7, leading=15)
    c.showPage()


def performance():
    page_start(4, "Stress test 01   /   Concurrent writes", "600 transfers with 12 workers",
               "Twelve workers each sent one HTTP request at a time until the group completed 600 transfers. Each request used a new UUID and a random pair of distinct accounts.")
    heading(198, "Which SQL gateways committed the requests?")
    colors = [teal, blue, gold]
    x = L
    for i, (g, n) in enumerate(steady["byGateway"].items()):
        w = CW*n/steady["successful"]
        rect(x, 219, w, 48, colors[i])
        label(x+w/2, 248, f"{g}     {n}  /  {n/6:.1f}%", 11.5, bold, white if i < 2 else navy, "center")
        x += w
    para(L, 290, "The API rotated through available pools. Each bar segment counts the gateway that returned the successful result. Retries can shift the distribution. Page 5 shows lease ownership.", size=10.6, leading=15, color=slate)
    heading(365, "End-to-end measurements")
    data = [
        ("Completed requests", f"{steady['successful']} of {steady['submitted']}", "One matching receipt per key"),
        ("Throughput", f"{steady['tps']:.2f} / s", f"{steady['seconds']:.2f} seconds of measured load"),
        ("Median latency", f"{steady['p50_ms']:.2f} ms", "Half of responses arrived by this time"),
        ("95th percentile", f"{steady['p95_ms']:.2f} ms", "Includes client-side retry delays"),
        ("Longest response", f"{steady['max_ms']:,.2f} ms", "Maximum observed HTTP duration"),
        ("Requests retried", f"{steady['retried']} of 600", f"{load['api']['retries']['serialization']} serialization retries in total")
    ]
    table(384, ["Measure", "Observed", "Interpretation"], data, [146, 105, CW-251], step=28)
    heading(624, "Balance check")
    para(L, 648, "The workload opened 48 accounts with EGP 10,000 each. Every transfer moved 1 to 100 piastres. The test rebuilt each expected balance from the requests and checked each stored receipt against the submitted UUID, sender, recipient and amount.", size=10.8, leading=15)
    rect(L, 708, CW, 57, pale, None, 4)
    for i, (name, value) in enumerate([("Opening total", "EGP 480,000"), ("Closing total", "EGP 480,000"), ("Incorrect balances", "0 of 48")]):
        x = L + 15 + i*169
        kicker(x, 727, name)
        label(x, 751, value, 14, bold, navy)
    c.showPage()


def outage():
    page_start(5, "Stress test 02   /   Connection failover", "When the second node stopped",
               "The test killed db2 during active HTTP traffic, checked that its SQL port was down, then ran a separate batch of 120 transfers. The same API process stayed up throughout.")
    heading(196, "Results by phase")
    rows = []
    for title, p in zip(["Before", "Interruption", "db2 offline", "Rejoined"], fail["phases"]):
        rows.append([title, p["successful"], *p["byGateway"].values(), f"{p['p95_ms']:,.2f}", f"{p['tps']:.2f}"])
    table(215, ["Phase", "Success", "db1", "db2", "db3", "p95 (ms)", "Tx / s"],
          rows, [104, 66, 50, 50, 50, 96, CW-416], right=range(1, 7), step=30, focus=3)
    para(L, 386, "The interruption phase includes requests already in flight when the stop command ran. The offline phase began after Docker and a direct SQL probe confirmed the outage.", size=10.5, leading=15, color=slate)
    rect(L, 420, CW, 71, sand, None, 4)
    kicker(L+13, 440, "Tail latency", amber)
    para(L+13, 460, f"The slowest response took {cut['max_ms']/1000:.2f} seconds. All 360 requests completed. Across the four phases the API retried {fail['api']['retries']['serialization']} serialization failures, {fail['api']['retries']['connection']} connection failures and {fail['api']['retries']['ambiguous']} uncertain commit.", CW-26, size=10.6, leading=15)
    heading(533, "Range ownership before and after the outage")
    prior = fail["cluster"]["ranges"]
    after = {r["range_id"]: r for r in fail["recovered"]["ranges"]}
    rows = [[r["table_name"], r["range_id"], ", ".join(sorted(r["voting_replicas"])),
             "Node " + r["lease_holder"], "Node " + after[r["range_id"]]["lease_holder"]] for r in prior]
    table(551, ["Table", "Range", "Voting nodes", "Lease before", "Lease after"], rows,
          [108, 68, 110, 110, CW-396], step=26)
    para(L, 682, "Node 2 held all three leases at the first sample. After it returned, node 1 held the accounts and customers leases, and node 3 held the transfers lease. A leaseholder coordinates access to a range. Any live SQL gateway can accept the request. [1, 5]", size=10.7, leading=15)
    label(L, 756, "All 360 receipts matched. The 48 test accounts again totaled EGP 480,000.", 10.8, bold, teal)
    c.showPage()


def reproduce():
    page_start(6, "Verification   /   Reproduction", "How to repeat the checks",
               "The recorded run used Node.js " + load["node"] + " on Windows with three CockroachDB v23.1.30 Linux containers in Docker Desktop. Run the commands from the repository root.")
    rect(L, 177, CW, 115, navy, None, 4)
    for i, (cmd, note) in enumerate([
        ("npm ci", "Install the locked dependencies."),
        ("npm run up", "Start nodes, create the schema and verify voters."),
        ("npm run verify", "Run tests, load, db2 outage, recovery and audit."),
        ("npm run down", "Stop the containers and retain their data volumes.")
    ]):
        label(L+15, 202+i*23, cmd, 11, mono, white)
        label(L+157, 202+i*23, note, 10.3, normal, white)
    heading(331, "Correctness tests")
    para(L, 355, "Eight unit tests and eight integration tests passed. Twelve identical concurrent sends yielded one new receipt and eleven replays. Of two withdrawals of 80 against a balance of 100, one succeeded and one was rejected. The payer retained 20.", size=10.8, leading=15)
    para(L, 412, "The integration suite forced CockroachDB to return 40001 after writing both balances. A separate test simulated a lost acknowledgement after a real commit. Each case ended with one receipt and one debit.", size=10.8, leading=15)
    heading(487, "Scope and limitations")
    para(L, 511, "All three stores share one computer. These tests cover a single database process failure. A host outage, loss of two voters or an API process failure would require further protection. This local lab uses insecure SQL and has no authentication or TLS. Use synthetic data only.", size=10.6, leading=15)
    para(L, 575, "The JSON files and TAP test log in results/recorded preserve the run. New benchmark files go to results/latest. Timing varies with contention and machine load. The audit checks all accounts, including earlier test runs.", size=10.6, leading=15)
    heading(645, "Technical references")
    refs = [
        ("Taft et al.   /   CockroachDB: The Resilient Geo-Distributed SQL Database", "https://www.cockroachlabs.com/pdf/cockroachdb-the-resilient-geo-distributed-sql-database-sigmod-2020.pdf"),
        ("Cockroach Labs   /   Transaction retry error reference", "https://www.cockroachlabs.com/docs/stable/transaction-retry-error-reference"),
        ("Cockroach Labs   /   Ambiguous results and SQLSTATE 40003", "https://www.cockroachlabs.com/blog/demonic-nondeterminism/"),
        ("node-postgres   /   Transactions on one client", "https://node-postgres.com/features/transactions"),
        ("Cockroach Labs   /   SHOW RANGES", "https://www.cockroachlabs.com/docs/stable/show-ranges")
    ]
    for i, (title, target) in enumerate(refs):
        label(L, 670+i*21, f"[{i+1}]", 9, bold, slate)
        link(L+23, 670+i*21, title, target, 9.8)
    c.showPage()


if __name__ == "__main__":
    c = Canvas(str(OUT/"Relay-Bank-Report.pdf"), pagesize=A4, invariant=True)
    c.setTitle("Relay Bank | Distributed Database Systems")
    c.setAuthor("Relay Bank")
    for section in (summary, erd, protocol, performance, outage, reproduce):
        section()
    c.save()
    c = Canvas(str(OUT/"Relay-Bank-ERD.pdf"), pagesize=A4, invariant=True)
    c.setTitle("Relay Bank | Entity relationship diagram")
    c.setAuthor("Relay Bank")
    erd(True)
    c.save()
