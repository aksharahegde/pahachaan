<script setup lang="ts">
const skills = [
  {
    name: "Engineering",
    slug: "akshara-engineering",
    description: "Full-stack product work, architecture, debugging, testing, and reviews",
  },
  {
    name: "Open source",
    slug: "akshara-open-source",
    description: "Project creation, maintenance, releases, documentation, and contributions",
  },
  {
    name: "Fiction",
    slug: "akshara-fiction",
    description: "Detective fiction, Charakapura mysteries, literary tragedy, and prose",
  },
  {
    name: "Publishing",
    slug: "akshara-publishing",
    description: "Blog articles, build-in-public writing, X and LinkedIn posts",
  },
  {
    name: "Video",
    slug: "akshara-video",
    description: "Old-west edits, sepia grading, storyboards, pacing, and sound",
  },
  {
    name: "Working style",
    slug: "akshara-working-style",
    description: "Collaboration, teaching, agent delegation, review, and delivery",
  },
] as const;
</script>

<template>
  <UPopover
    mode="hover"
    :open-delay="180"
    :close-delay="120"
    :content="{ side: 'bottom', align: 'start', sideOffset: 10 }"
    :ui="{
      content:
        'skill-popover w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-zinc-200 bg-white/95 p-4 shadow-lg backdrop-blur-sm dark:border-zinc-700 dark:bg-zinc-900/95',
    }"
  >
    <a
      href="/be-like-akshara/SKILL.md"
      download="be-like-akshara.md"
      data-testid="resource-be-like-akshara-link"
      class="inline-flex items-center gap-2 text-[12px] font-semibold text-zinc-700 transition hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
    >
      <span>Be Like Akshara</span>
      <span class="font-normal text-zinc-500 dark:text-zinc-400">
        — Download the complete skill
      </span>
    </a>

    <template #content>
      <div class="space-y-4">
        <div class="space-y-1.5">
          <h3 class="text-[13px] font-semibold leading-snug text-zinc-950 dark:text-zinc-50">
            Be Like Akshara Hegde
          </h3>
          <p class="text-[12px] leading-5 text-zinc-600 dark:text-zinc-300">
            One standalone skill containing the router and all specialist guidance. Or download only the focused skill you need.
          </p>
          <a
            href="/be-like-akshara/SKILL.md"
            download="be-like-akshara.md"
            class="inline-flex text-[12px] font-semibold text-zinc-900 underline underline-offset-4 dark:text-zinc-100"
          >
            Download all-in-one skill
          </a>
        </div>

        <div class="space-y-2">
          <p class="text-[11px] font-semibold uppercase tracking-[0.14em] text-zinc-500 dark:text-zinc-400">
            Individual skills
          </p>
          <ul class="space-y-2">
            <li v-for="skill in skills" :key="skill.slug" class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="text-[12px] font-medium text-zinc-800 dark:text-zinc-100">
                  {{ skill.name }}
                </p>
                <p class="text-[11px] leading-4 text-zinc-500 dark:text-zinc-400">
                  {{ skill.description }}
                </p>
              </div>
              <a
                :href="`/be-like-akshara/skills/${skill.slug}/SKILL.md`"
                :download="`${skill.slug}.md`"
                class="shrink-0 text-[11px] font-semibold text-zinc-700 underline underline-offset-4 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
              >
                Download
              </a>
            </li>
          </ul>
        </div>
        <a
          href="/be-like-akshara/README.md"
          download="README.md"
          class="text-[11px] text-zinc-500 underline underline-offset-4 dark:text-zinc-400"
        >
          Installation instructions
        </a>
      </div>
    </template>
  </UPopover>
</template>

<style scoped>
:deep(.skill-popover[data-state="open"]) {
  animation: skill-popover-in 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
}

:deep(.skill-popover[data-state="closed"]) {
  animation: skill-popover-out 160ms cubic-bezier(0.4, 0, 1, 1) both;
}

@keyframes skill-popover-in {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.98);
  }

  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes skill-popover-out {
  from {
    opacity: 1;
    transform: translateY(0) scale(1);
  }

  to {
    opacity: 0;
    transform: translateY(4px) scale(0.98);
  }
}
</style>
