"""Audit the vendored primary math bank against the pinned source and its validators."""

import ast
import argparse
import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
VENDOR = ROOT / "web" / "vendor" / "cn-math-taxonomy"
SOURCE = ROOT / json.loads((VENDOR / "SOURCE.json").read_text(encoding="utf-8"))["checkout"]
POOL_POLICY = ROOT / "web" / "core" / "question-pool-policy.json"
sys.path.insert(0, str(SOURCE / "scripts"))

from check_figures import question_figure_problems
from primary_recheck import ParseError, solve_question
from verify_questions import V, verify_all


def read_data(name):
    return json.loads((VENDOR / "data" / name).read_text(encoding="utf-8"))


def has_figure(question):
    return bool(question.get("figure") or any(choice.get("figure") for choice in question.get("choices", [])))


def blind_check(question):
    visible = {key: question[key] for key in ("type", "prompt", "choices") if key in question}
    try:
        derived = solve_question(visible)
    except ParseError:
        return None
    expected = question["answer"]
    if question["type"] == "numeric":
        derived, expected = map(V.parse_numeric_answer, (derived, expected))
    return derived == expected


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write-self-study", action="store_true", help="update the verified child self-study pool")
    args = parser.parse_args()
    self_study = {"sourceVersion": json.loads((VENDOR / "SOURCE.json").read_text())["commit"],
                  "questionsHash": hashlib.sha256((VENDOR / "data" / "questions.json").read_bytes()).hexdigest(),
                  "stemSolved": [], "calculated": []}
    issues = []
    for name in ("topics.json", "dependencies.json", "questions.json", "id-aliases.json",
                 "cn-curriculum-standards.json"):
        if (SOURCE / "data" / name).read_bytes() != (VENDOR / "data" / name).read_bytes():
            issues.append(f"{name}: vendored data differs from the pinned upstream copy")

    topics = {
        topic["id"]: topic for topic in read_data("topics.json")
        if topic["id"].startswith("cnm_") and topic.get("grade") in range(1, 7)
    }
    questions = [question for question in read_data("questions.json") if question.get("topicId") in topics]
    policy = json.loads(POOL_POLICY.read_text(encoding="utf-8"))
    self_study["questionPoolVersion"] = policy["current"]
    excluded = policy["versions"][policy["current"]]
    for question_id in set(excluded) - {question["id"] for question in questions}:
        issues.append(f"{question_id}: restriction does not match a primary question")
    for question_id, reason in excluded.items():
        if not isinstance(reason, str) or not reason.strip():
            issues.append(f"{question_id}: restriction needs a review reason")
    format_issues, _ = V.question_errors(questions, topics)
    issues.extend(format_issues)
    if issues:
        print("\n".join(issues), file=sys.stderr)
        return 1

    grade_stats = {grade: Counter() for grade in range(1, 7)}
    for question in questions:
        question_id = question["id"]
        stats = grade_stats[topics[question["topicId"]]["grade"]]
        stats["total"] += 1
        stats["excluded"] += question_id in excluded
        stats[question["type"]] += 1
        stats["illustrated"] += has_figure(question)
        stats["hidden"] += question.get("hideChoiceText", False)
        issues.extend(question_figure_problems(question))

        if re.search(r"如图|见图|下图|左图|右图|上图|请看图|观察下图", question["prompt"]) and not has_figure(question):
            issues.append(f"{question_id}: stem refers to an absent figure")

        if question["type"] == "choice":
            answers = re.findall(r"(?:故选|所以选|应选)\s*([A-D])\b", question["explanation"])
            if any(answer != question["answer"] for answer in answers):
                issues.append(f"{question_id}: explanation names a different option than the key")

        verification = verify_all([question])
        for mismatch in verification["mismatch"]:
            issues.append(f"{question_id}: {mismatch['detail']}")
        calculated = False
        if question_id in verification["auto_verified"]:
            stats["source_verified"] += 1
            expression = ast.parse(question["verify"], mode="eval").body
            stats["source_literals"] += isinstance(expression, ast.Constant)
            # Unary signs on constants, strings and literal tuples are still just answers.
            calculated = any(isinstance(node, (ast.BinOp, ast.Compare, ast.Call, ast.ListComp,
                                               ast.GeneratorExp, ast.IfExp, ast.BoolOp)) for node in ast.walk(expression))

        # For hidden choices, the authoritative names are absent from the learner's screen.
        blind = None
        if not question.get("hideChoiceText"):
            blind = blind_check(question)
            if blind is False:
                issues.append(f"{question_id}: independent stem solver disagrees with the key")
            stats["stem_solved"] += blind is True

        online = question["type"] == "choice" or (question["type"] == "numeric" and
                 re.fullmatch(r"-?[0-9]+(?:[./][0-9]+)?", question["answer"]))
        if online and question_id not in excluded and (blind is True or calculated):
            self_study["stemSolved" if blind is True else "calculated"].append(question_id)
            stats["self_study"] += 1

    print(f"Primary math: {len(questions)} questions, {len(topics)} topics")
    print(f"Current pool {policy['current']}: {len(questions) - len(excluded)} eligible, {len(excluded)} excluded")
    for grade, stats in grade_stats.items():
        if not stats["total"]:
            issues.append(f"Grade {grade}: no questions")
        print(
            f"Grade {grade}: {stats['total']} total, {stats['total'] - stats['excluded']} eligible, "
            f"{stats['numeric']} numeric, {stats['choice']} choice, "
            f"{stats['illustrated']} illustrated ({stats['hidden']} hidden labels), "
            f"{stats['source_verified']} source checks ({stats['source_literals']} literal), "
            f"{stats['total'] - stats['source_verified']} without a passing source check, "
            f"{stats['stem_solved']} independently solved from the stem and options, {stats['self_study']} child self-study questions"
        )
    for question_id, reason in sorted(excluded.items()):
        print(f"Excluded {question_id} {reason}")
    output_path = ROOT / "web" / "core" / "self-study-bank.json"
    if not issues:
        if args.write_self_study:
            output_path.write_text(json.dumps(self_study, indent=2) + "\n", encoding="utf-8")
        elif not output_path.exists() or json.loads(output_path.read_text()) != self_study:
            issues.append("Self-study bank differs from the audit; rerun with --write-self-study")
    if issues:
        print("\n".join(issues), file=sys.stderr)
    return bool(issues)


if __name__ == "__main__":
    sys.exit(main())
