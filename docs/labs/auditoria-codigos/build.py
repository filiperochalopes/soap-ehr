"""Builds the audit page of the measurement codes, or reads back the decisions exported from it.

    python3 docs/labs/auditoria-codigos/build.py build <athena.zip>
    python3 docs/labs/auditoria-codigos/build.py read <export.json>

Version 1 of the page was answered on 25/12/2026 (decisoes-v1.json) and applied to the code. It is kept as it was answered:
another round needs new alternatives in dados.ts and another artifact id.

`build` stops if any code, name or concept id is not a valid standard Measurement concept of that Athena download.
`read` changes nothing: it checks that the export belongs to this page and to the current sources, and lists what was decided.
Needs the page templates of the interactive-audit-html skill (AUDIT_SKILL_DIR).
"""
import csv
import io
import json
import os
import pathlib
import re
import subprocess
import sys
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PAGE = HERE / "codigos-medidas.html"
SKILL = pathlib.Path(os.environ.get("AUDIT_SKILL_DIR", pathlib.Path.home() / ".hermes/profiles/coder/skills/software-development/interactive-audit-html"))


def content():
    done = subprocess.run(["npx", "tsx", str(HERE / "dados.ts")], cwd=ROOT, capture_output=True, text=True)
    if done.returncode:
        sys.exit(done.stderr[-1500:])
    return json.loads(done.stdout)


def check_vocabulary(codes, athena):
    csv.field_size_limit(10**9)
    wanted = {(item["system"], item["code"]) for item in codes}
    found = {}
    with zipfile.ZipFile(athena) as archive:
        name = next(entry for entry in archive.namelist() if pathlib.PurePath(entry).name == "CONCEPT.csv")
        rows = csv.DictReader(io.TextIOWrapper(archive.open(name), encoding="utf-8"), delimiter="\t", quoting=csv.QUOTE_NONE)
        for row in rows:
            key = (row["vocabulary_id"], row["concept_code"])
            if key in wanted:
                found[key] = row
    wrong = []
    for item in codes:
        row = found.get((item["system"], item["code"]))
        valid = row and row["concept_name"] == item["name"] and row["standard_concept"] == "S" and row["domain_id"] == "Measurement" and not row["invalid_reason"]
        if not valid or ("conceptId" in item and int(row["concept_id"]) != item["conceptId"]):
            wrong.append(f'{item["system"]} {item["code"]} {item["name"]}')
    if wrong:
        sys.exit("Not in the vocabulary as written:\n" + "\n".join(wrong))
    return len(wanted)


def build(athena):
    sys.path.insert(0, str(SKILL / "scripts"))
    from assemble_page import assemble, write_page

    data = content()
    checked = check_vocabulary(data["verify"], athena)
    write_page(assemble(data["page"]), PAGE, public=True)
    print(f'{PAGE}: {len(data["page"]["cards"])} cards, {checked} distinct codes checked')


def read(export):
    page = json.loads(re.search(r'<script id="data" type="application/json">(.*?)</script>', PAGE.read_text(), re.S).group(1))
    answer = json.loads(pathlib.Path(export).read_text())
    if (answer.get("artifact_id"), answer.get("decision_step")) != (page["artifact_id"], page["step"]):
        sys.exit("This export belongs to another page.")
    if answer.get("source_fingerprints") != page["fingerprints"]:
        sys.exit("The export was made from another version of the page.")
    if content()["page"]["fingerprints"] != page["fingerprints"]:
        sys.exit("The sources changed after the page was built: build it again and import the export there.")
    decided = {row["row_id"]: row for row in answer["decisions"]}
    if set(decided) != {card["id"] for card in page["cards"]} or len(decided) != len(answer["decisions"]):
        sys.exit("The export does not have the same items as the page.")
    print(f'revisor: {answer["reviewer"]} | completo: {answer["complete"]}')
    for card in page["cards"]:
        row = decided[card["id"]]
        labels = {option["value"]: f'{option["label"]} [{option["hint"]}]' for option in card["control"]["options"]}
        if row["decision"] != "pendente" and row["decision"] not in labels:
            sys.exit(f'{card["id"]}: this answer does not exist on its card.')
        if row["decision"] != "aprovar" or row["note"]:
            print(f'{card["id"]}: {labels.get(row["decision"], "PENDENTE")}{" | " + row["note"] if row["note"] else ""}')
    print("aprovados:", sum(row["decision"] == "aprovar" for row in decided.values()))


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in ("build", "read"):
        sys.exit(__doc__)
    {"build": build, "read": read}[sys.argv[1]](sys.argv[2])
