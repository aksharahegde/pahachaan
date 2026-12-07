import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const root = process.cwd();
const publicRoot = join(root, "public", "be-like-akshara");
const sourceRoot = join(root, ".agents", "skills");
const specialists = [
  "akshara-engineering",
  "akshara-open-source",
  "akshara-fiction",
  "akshara-publishing",
  "akshara-video",
  "akshara-working-style",
];

const readSkill = async (name) =>
  readFile(join(sourceRoot, name, "SKILL.md"), "utf8");

const stripFrontmatter = (markdown) =>
  markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();

const router = await readSkill("be-like-akshara");
const sections = [];
for (const name of specialists) {
  const source = await readSkill(name);
  const body = stripFrontmatter(source);
  sections.push(`## Specialist: ${name}\n\n${body}`);
  const destination = join(publicRoot, "skills", name, "SKILL.md");
  await mkdir(dirname(destination), { recursive: true });
  await writeFile(destination, source);
}

const bundle = [
  router.replace(
    /^description:.*$/m,
    "description: A self-contained guide to Akshara Hegde's engineering, open-source, fiction, publishing, video, and collaboration preferences. Includes all specialist guidance."
  ).replace(
    /^name:.*$/m,
    "name: be-like-akshara"
  ).trimEnd(),
  stripFrontmatter(router),
  "# Included specialist guidance",
  ...sections,
].join("\n\n---\n\n") + "\n";

await mkdir(publicRoot, { recursive: true });
await writeFile(join(publicRoot, "SKILL.md"), bundle);

const links = specialists.map((name) =>
  `- [${name}](./skills/${name}/SKILL.md)`
).join("\n");
const readme = `# Be Like Akshara — downloadable skills

The all-in-one [SKILL.md](./SKILL.md) includes the router and all six specialist guides, so it can be installed as a standalone skill without fetching any other files.

## Download individual skills

${links}

Each individual file is a complete, independently installable skill with its own frontmatter.

## Install

For a single all-in-one skill, download \`SKILL.md\` into your agent's skill directory as \`be-like-akshara/SKILL.md\`.

For focused skills, download the relevant specialist file into \`<agent-skill-directory>/<skill-name>/SKILL.md\`. Codex uses \`.agents/skills/\`; Claude Code uses \`.claude/skills/\`.
`;
await writeFile(join(publicRoot, "README.md"), readme);
