"""PDF extraction and LLM-based metadata extraction."""
import json
import re
from pathlib import Path
from typing import Optional

import pdfplumber


def extract_text_from_pdf(pdf_path: Path, max_pages: int = 12) -> str:
    """Extract text from a PDF file using pdfplumber."""
    text_parts = []
    try:
        with pdfplumber.open(str(pdf_path)) as pdf:
            pages = pdf.pages[:max_pages]
            for page in pages:
                page_text = page.extract_text()
                if page_text:
                    text_parts.append(page_text.strip())
    except Exception as e:
        raise RuntimeError(f"Failed to extract text from {pdf_path.name}: {e}")

    if not text_parts:
        raise RuntimeError(f"No text found in {pdf_path.name}. The PDF may be image-based.")

    return "\n\n".join(text_parts)


def extract_paper_metadata(
    text: str,
    api_key: str,
    model: str,
    base_url: str = "https://api.openai.com/v1",
) -> dict:
    """Use LLM to extract structured metadata from paper text."""
    from openai import OpenAI

    client = OpenAI(api_key=api_key, base_url=base_url)

    # Truncate to avoid token limits
    truncated = text[:5000]

    prompt = f"""You are an academic paper analyzer. Extract structured metadata from this paper text.

PAPER TEXT:
{truncated}

Return a JSON object with these EXACT fields (all required):
{{
  "title": "exact paper title (extract from the text)",
  "domain": "primary research domain (e.g., Computer Vision, NLP, Machine Learning, Robotics, etc.)",
  "sub_domains": ["subdomain1", "subdomain2", "subdomain3"],
  "idea": "core innovation/contribution in 1-2 clear sentences",
  "base_problem": "the fundamental problem this paper addresses",
  "solution_pattern": "the main approach/method used to solve the problem",
  "story": "the narrative arc: why this research matters and what changes with this work",
  "application": "practical applications of this work"
}}

Return ONLY valid JSON. No markdown, no code fences, no extra text."""

    response = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.0,
        max_tokens=1000,
    )

    content = response.choices[0].message.content.strip()
    # Strip markdown fences if present
    content = re.sub(r"^```(?:json)?\s*\n?", "", content)
    content = re.sub(r"\n?```\s*$", "", content)
    content = content.strip()

    try:
        return json.loads(content)
    except json.JSONDecodeError as e:
        # Try to extract JSON from response
        match = re.search(r"\{.*\}", content, re.DOTALL)
        if match:
            return json.loads(match.group())
        raise RuntimeError(f"LLM returned invalid JSON: {e}\nResponse: {content[:500]}")


def generate_pattern_description(
    cluster_papers: list[dict],
    api_key: str,
    model: str,
    base_url: str = "https://api.openai.com/v1",
) -> dict:
    """Generate a pattern description for a cluster of similar papers."""
    from openai import OpenAI

    client = OpenAI(api_key=api_key, base_url=base_url)

    papers_summary = "\n".join(
        f"- [{p.get('title', 'Unknown')}]: {p.get('idea', '')}"
        for p in cluster_papers[:8]
    )

    prompt = f"""You are a research pattern analyst. Given these papers from the same research cluster, synthesize a writing pattern.

Papers in this cluster:
{papers_summary}

Create a unified pattern with these fields:
{{
  "name": "concise pattern name (5-8 words, starts with a strong action verb like 'Reframing', 'Bridging', 'Scaling', 'Unifying', etc.)",
  "representative_ideas": ["idea1", "idea2", "idea3"],
  "common_problems": ["problem1", "problem2"],
  "solution_approaches": ["approach1", "approach2"],
  "story": "synthesized narrative of what unifies these papers"
}}

Return ONLY valid JSON. No markdown, no code fences."""

    response = client.chat.completions.create(
        model=model,
        messages=[{"role": "user", "content": prompt}],
        temperature=0.3,
        max_tokens=800,
    )

    content = response.choices[0].message.content.strip()
    content = re.sub(r"^```(?:json)?\s*\n?", "", content)
    content = re.sub(r"\n?```\s*$", "", content)

    try:
        return json.loads(content.strip())
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", content, re.DOTALL)
        if match:
            return json.loads(match.group())
        return {
            "name": f"Pattern from {len(cluster_papers)} papers",
            "representative_ideas": [p.get("idea", "") for p in cluster_papers[:3]],
            "common_problems": [],
            "solution_approaches": [],
            "story": "A collection of related research papers.",
        }
