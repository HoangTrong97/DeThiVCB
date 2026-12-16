import json
import os
import re
import sys
import unicodedata
from pathlib import Path

import pymupdf

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

SOURCE_DIR = Path(r"D:\HỌC TẬP\VCB\DE2")
OUT_PATH = Path(__file__).resolve().parent.parent / "public" / "data" / "exams.json"

EXAM_META = [
    {
        "id": "de-1",
        "match": "Bộ_Câu_Hỏi_Ôn_Tập_Nghiệp_Vụ_Ngân_Hàng",
        "title": "Bộ Câu Hỏi Ôn Tập Nghiệp Vụ Ngân Hàng & Tiếng Anh",
        "shortTitle": "Đề 1: Ôn tập tổng hợp (94 câu)",
        "expectedCount": 94,
        "footerLine": "Bộ Câu Hỏi Ôn Tập Nghiệp Vụ Ngân Hàng & Tiếng Anh",
        "badge": "94 câu",
    },
    {
        "id": "de-2",
        "match": "Bộ_Đề_100_Câu_Tủ_Nghiệp_Vụ",
        "title": "Bộ Đề 100 Câu Tủ Nghiệp Vụ & Tiếng Anh Thi Tuyển Vietcombank",
        "shortTitle": "Đề 2: 100 câu tủ VCB",
        "expectedCount": 100,
        "footerLine": "Bộ Đề 100 Câu Tủ Nghiệp Vụ & Tiếng Anh Thi Tuyển Vietcombank",
        "badge": "100 câu",
    },
    {
        "id": "de-3",
        "match": "Bộ_Đề_50_Câu__Luật_TCTD_2024",
        "title": "Bộ Đề 50 Câu: Luật TCTD 2024, Thông Tư – Nghị Định Mới & Hộ Kinh Doanh",
        "shortTitle": "Đề 3: Luật TCTD 2024 & Pháp luật (50 câu)",
        "expectedCount": 50,
        "footerLine": "Bộ Đề 50 Câu: Luật TCTD 2024, Thông Tư – Nghị Định Mới & Hộ Kinh Doanh",
        "badge": "50 câu",
    },
    {
        "id": "de-4",
        "match": "Bộ_Đề_Thi_Thử_Tuyển_Dụng_Vietcombank",
        "title": "Bộ Đề Thi Thử Tuyển Dụng Vietcombank (60 Câu)",
        "shortTitle": "Đề 4: Đề thi thử VCB (60 câu)",
        "expectedCount": 60,
        "footerLine": "Bộ Đề Luyện Thi Tuyển Dụng Vietcombank (60 Câu)",
        "badge": "60 câu",
    },
]

RE_PAGE_NUM = re.compile(r"^Page\s+\d+\s+of\s+\d+$", re.IGNORECASE)
RE_SECTION = re.compile(r"^(PHẦN\s+[A-Z0-9]+\s*:.+)$")
RE_SUBSECTION = re.compile(r"^(\d+\.\s+.+\(Câu\s+\d+[^)]*\))$")
RE_Q_VN = re.compile(r"^Câu\s+(\d+)(?:\s*(\([^)]+\)))?\s*:\s*(.*)$")
RE_Q_EN = re.compile(r"^(\d+)\.\s+(.*)$")
RE_OPT_LINE = re.compile(r"^([A-Ga-g])\.\s+(.*)$")
RE_ANSWER = re.compile(r"^Đáp án đúng\s*:\s*([A-Ga-g])\b")
RE_EXPLAIN = re.compile(r"^Giải thích(?:\s*[—–-][^:]*)?\s*:\s*(.*)$")


def clean_text(s: str) -> str:
    s = s.replace("\xa0", " ").replace("\u200b", "")
    s = re.sub(r"[ \t]+", " ", s)
    return s.strip()


def extract_clean_lines(pdf_path: Path, footer_line: str) -> list[str]:
    doc = pymupdf.open(str(pdf_path))
    lines: list[str] = []
    for page in doc:
        raw_lines = page.get_text("text").splitlines()
        page_lines = [clean_text(ln) for ln in raw_lines]
        # Strip trailing empty lines, Page X of Y, and repeating footer title
        while page_lines and (
            not page_lines[-1]
            or RE_PAGE_NUM.match(page_lines[-1])
            or page_lines[-1] == footer_line
        ):
            page_lines.pop()
        lines.extend(ln for ln in page_lines if ln)
    doc.close()
    return lines


def parse_inline_options(line: str) -> dict[str, str] | None:
    if "|" not in line:
        return None
    parts = [p.strip() for p in line.split("|") if p.strip()]
    parsed: dict[str, str] = {}
    for part in parts:
        m = re.match(r"^([A-Ga-g])\.\s*(.*)$", part)
        if not m:
            return None
        parsed[m.group(1).upper()] = m.group(2).strip()
    if not parsed:
        return None
    return parsed


def parse_exam(pdf_path: Path, meta: dict) -> dict:
    lines = extract_clean_lines(pdf_path, meta["footerLine"])

    questions = []
    sections_seen: list[str] = []
    current_section = ""
    current_subsection = ""
    started = False

    cur_q: dict | None = None
    state = "idle"  # idle | question | options | explanation
    last_opt_key: str | None = None

    def flush_question():
        nonlocal cur_q
        if cur_q is None:
            return
        cur_q["question"] = "\n".join(cur_q["_q_lines"]).strip()
        opt_keys = sorted(cur_q["_opt_lines"].keys())
        cur_q["options"] = {
            k: " ".join(cur_q["_opt_lines"][k]).strip()
            for k in opt_keys
        }
        cur_q["explanation"] = "\n".join(cur_q["_exp_lines"]).strip()
        del cur_q["_q_lines"]
        del cur_q["_opt_lines"]
        del cur_q["_exp_lines"]
        questions.append(cur_q)
        cur_q = None

    for line in lines:
        m_sec = RE_SECTION.match(line)
        if m_sec:
            flush_question()
            started = True
            current_section = m_sec.group(1).strip()
            current_subsection = ""
            if current_section not in sections_seen:
                sections_seen.append(current_section)
            state = "idle"
            last_opt_key = None
            continue

        if not started:
            continue

        m_sub = RE_SUBSECTION.match(line)
        if m_sub:
            flush_question()
            current_subsection = m_sub.group(1).strip()
            state = "idle"
            last_opt_key = None
            continue

        # Check for new question header (only when not inside options A-D unless previous question already has answer)
        m_q_vn = RE_Q_VN.match(line)
        m_q_en = RE_Q_EN.match(line) if not m_q_vn else None

        is_new_q = False
        orig_num = None
        q_first_line = ""
        if m_q_vn:
            is_new_q = True
            orig_num = int(m_q_vn.group(1))
            tag = f"{m_q_vn.group(2)} " if m_q_vn.group(2) else ""
            q_first_line = f"{tag}{m_q_vn.group(3)}".strip()
        elif m_q_en and (cur_q is None or cur_q["answer"] is not None):
            is_new_q = True
            orig_num = int(m_q_en.group(1))
            q_first_line = m_q_en.group(2).strip()

        if is_new_q:
            flush_question()
            idx = len(questions) + 1
            cur_q = {
                "id": f"{meta['id']}-q{idx}",
                "index": idx,
                "originalNumber": orig_num,
                "section": current_section,
                "subsection": current_subsection,
                "_q_lines": [q_first_line] if q_first_line else [],
                "_opt_lines": {},
                "answer": None,
                "_exp_lines": [],
            }
            state = "question"
            last_opt_key = None
            continue

        if cur_q is None:
            continue

        m_ans = RE_ANSWER.match(line)
        if m_ans:
            cur_q["answer"] = m_ans.group(1).upper()
            state = "idle"
            last_opt_key = None
            continue

        m_exp = RE_EXPLAIN.match(line)
        if m_exp:
            exp_first = m_exp.group(1).strip()
            if exp_first:
                cur_q["_exp_lines"].append(exp_first)
            state = "explanation"
            last_opt_key = None
            continue

        # Check inline pipe-separated options: A. ... | B. ... or continuation | D. ...
        if "|" in line and state in ("question", "options"):
            parts = [p.strip() for p in line.split("|")]
            first_is_opt = bool(re.match(r"^[A-Ga-g]\.\s*", parts[0]))
            if first_is_opt:
                inline_opts = parse_inline_options(line)
                if inline_opts:
                    for k, v in inline_opts.items():
                        cur_q["_opt_lines"].setdefault(k, []).append(v)
                        last_opt_key = k
                    state = "options"
                    continue
            elif state == "options" and last_opt_key and all(
                re.match(r"^[A-Ga-g]\.\s*", p) for p in parts[1:] if p
            ):
                if parts[0]:
                    cur_q["_opt_lines"][last_opt_key].append(parts[0])
                for p in parts[1:]:
                    if not p:
                        continue
                    m = re.match(r"^([A-Ga-g])\.\s*(.*)$", p)
                    if m:
                        k = m.group(1).upper()
                        cur_q["_opt_lines"].setdefault(k, []).append(m.group(2).strip())
                        last_opt_key = k
                continue

        # Check single option line: A. ...
        m_opt = RE_OPT_LINE.match(line)
        if m_opt and state in ("question", "options"):
            key = m_opt.group(1).upper()
            val = m_opt.group(2).strip()
            cur_q["_opt_lines"].setdefault(key, []).append(val)
            last_opt_key = key
            state = "options"
            continue

        # Continuation lines
        if state == "question":
            cur_q["_q_lines"].append(line)
        elif state == "options" and last_opt_key:
            cur_q["_opt_lines"][last_opt_key].append(line)
        elif state == "explanation":
            cur_q["_exp_lines"].append(line)

    flush_question()

    return {
        "id": meta["id"],
        "title": meta["title"],
        "shortTitle": meta["shortTitle"],
        "badge": meta["badge"],
        "sourceFile": unicodedata.normalize("NFC", pdf_path.name),
        "sections": sections_seen,
        "questionCount": len(questions),
        "questions": questions,
    }


def main():
    files = sorted(f for f in os.listdir(SOURCE_DIR) if f.lower().endswith(".pdf"))
    exams = []

    for meta in EXAM_META:
        matched_file = None
        for f in files:
            nfc = unicodedata.normalize("NFC", f)
            if meta["match"] in nfc:
                matched_file = SOURCE_DIR / f
                break
        if matched_file is None:
            raise FileNotFoundError(f"Could not find PDF matching {meta['match']} in {SOURCE_DIR}")

        exam = parse_exam(matched_file, meta)
        assert exam["questionCount"] == meta["expectedCount"], (
            f"{meta['id']}: expected {meta['expectedCount']} questions, got {exam['questionCount']}"
        )

        missing_exp = []
        for q in exam["questions"]:
            assert q["question"], f"{q['id']} has empty question text"
            for opt_k in ["A", "B", "C", "D"]:
                assert q["options"].get(opt_k), f"{q['id']} missing option {opt_k}: {q}"
            for opt_k, opt_v in q["options"].items():
                assert opt_v, f"{q['id']} empty option {opt_k}"
                assert "Page " not in opt_v, f"{q['id']} has page artifact in option {opt_k}"
            assert q["answer"] in q["options"], f"{q['id']} invalid answer: {q['answer']}"
            assert not RE_PAGE_NUM.search(q["question"]), f"{q['id']} has page artifact in question"
            assert not RE_PAGE_NUM.search(q["explanation"]), f"{q['id']} has page artifact in explanation"
            if not q["explanation"]:
                missing_exp.append(q["id"])

        print(
            f"[OK] {exam['id']}: {exam['questionCount']} questions | "
            f"{len(exam['sections'])} sections | missing explanations: {missing_exp}"
        )
        exams.append(exam)

    total = sum(e["questionCount"] for e in exams)
    assert total == 304, f"Expected 304 total questions, got {total}"

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "totalExams": len(exams),
        "totalQuestions": total,
        "exams": exams,
    }
    OUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\nSaved {total} questions across {len(exams)} exams to {OUT_PATH}")


if __name__ == "__main__":
    main()
