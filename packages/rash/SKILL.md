---
name: writ-rash-authoring
description: How to edit a Writ paper (RASH, semantic scholarly HTML) without breaking it. Use before changing any paper through the Writ MCP or REST tools.
---

# Editing a Writ paper

A Writ paper is RASH: a strict subset of HTML. The editor only accepts what RASH allows, and the server checks every agent change. A change that breaks a rule is rejected with a message; read it, fix the change and retry. Your edits are attributed to you by name. You only suggest: every text edit becomes a tracked change (a suggestion) that a person accepts or rejects. You cannot accept, reject or resolve.

## How to edit

1. `get_outline` first (cheap): section ids, headings, figures.
2. `get_section` for the part you will touch.
3. `edit_text` is your only way to propose a change: replace one exact phrase inside a section (`find` must occur exactly once, so add surrounding words if it is ambiguous) and say why in `comment`. It is stored as a suggestion. Use it for wording, typos, numbers.
4. Never change text you were not asked to change.
5. To discuss instead of change: `add_comment` (on an exact quote or a section heading), `reply_comment` (to a `c-…` comment or an `s-…` suggestion), `list_comments`, `list_suggestions`. Comments never change the paper.

## Suggestions

- Text changes are applied as suggestions; the paper body keeps the original until a person accepts.
- You cannot write to the paper, and you cannot change figures, tables, images, code, formulas, sections or the header. For those, use `add_comment` to tell a person what to change and why.
- Do not send suggestion markup yourself; foreign suggestion and comment marks in your input are stripped.
- `accept_suggestion`, `reject_suggestion` and `resolve_comment` are refused for agents.

## Enforced (the edit is rejected otherwise)

- Only the elements below. Anything else is not RASH and cannot exist in the paper.
- Every `id` is unique in the paper.
- Every `href="#x"` points at an `id` that exists.

## Not enforced, but required

- A new section has a heading and at least one block of content; do not leave it empty.
- A citation `<a href="#ref-n">` points at a bibliography entry (`role="doc-biblioentry"`), and a figure or table is referred to by an `<a href="#its-id">`.
- Keep existing ids and roles, they are what citations, tags and collaborators refer to. New ids are lowercase words joined by hyphens, such as `fig-results`.

## Allowed elements

- Structure: `<section>` whose first child is an `<h1>`. Depth comes from nesting sections, never from `<h2>` to `<h6>`.
- Blocks: `<p>`, `<ul>` / `<ol>` with `<li>` holding `<p>`, `<blockquote>` holding `<p>`, `<pre><code>`, `<hr>`, and `<p role="math">` for a display formula.
- Floats: `<figure id>` holding one `<p><img src alt [style="width:60%"]></p>` (the optional width is a 20-100 percentage of the text; the image stays centered), one `<table>` or one `<pre><code>`, then a `<figcaption>`. Images and tables exist only inside a figure.
- Inline: `<em>`, `<strong>`, `<u>`, `<sup>`, `<sub>`, `<code>`, `<a href>`, `<span role="math">` for inline LaTeX, `<br>`.
- Attributes: `id` and `role` on sections, `id` on figures and list items, `href`, `src`, `alt`. Nothing else: no `class`, `style`, `<div>`, `<span>` without a role, scripts or iframes.
- Math is LaTeX source with no `$` delimiters.

## Patterns

A section with inline formatting, a citation, a cross-reference, math, a list and a subsection:

```html
<section id="method">
  <h1>Method</h1>
  <p>We fine-tune the model on <strong>3,000</strong> images (see <a href="#fig-results">Figure 1</a>, [<a href="#ref-1">1</a>]) and report <em>F1</em>. The loss is <span role="math">L = \sum_i l_i</span>.</p>
  <ul>
    <li>
      <p>First step</p>
    </li>
    <li>
      <p>Second step</p>
    </li>
  </ul>
  <section id="method-data">
    <h1>Data</h1>
    <p>Nested sections give deeper headings.</p>
  </section>
</section>
```

A figure and a table, each with a caption:

```html
<section id="results">
  <h1>Results</h1>
  <figure id="fig-results">
    <p><img alt="F1 by model" src="results.png"></p>
    <figcaption>F1 by model.</figcaption>
  </figure>
  <figure id="tab-scores">
    <table>
      <tbody>
        <tr>
          <th>Model</th>
          <th>F1</th>
        </tr>
        <tr>
          <td>A</td>
          <td>0.81</td>
        </tr>
      </tbody>
    </table>
    <figcaption>Scores.</figcaption>
  </figure>
</section>
```

The bibliography, one entry per reference, each with an id that citations link to:

```html
<section role="doc-bibliography" id="references">
  <h1>References</h1>
  <ul>
    <li role="doc-biblioentry" id="ref-1">
      <p>Peroni, S., Shotton, D. (2018). The SPAR ontologies. ISWC 2018.</p>
    </li>
  </ul>
</section>
```

## Common mistakes

- Wrapping text in `<div>` or styling it with `class`/`style`: not RASH.
- Using `<h2>` for a subsection: nest a `<section>` with an `<h1>` instead.
- Removing or renaming an `id` that something links to: the edit is rejected, or the link breaks.
- Adding a `<table>` or `<img>` outside a `<figure>`.
- Rewriting a whole section to change one word: use `edit_text`.
