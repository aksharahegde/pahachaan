import { defineMarkdownDocumentComponent } from "@comark/vue";
import ProseImg from "~/components/content/ProseImg.vue";
import CodePre from "~/components/content/CodePre.vue";

export const ArticleRenderer = defineMarkdownDocumentComponent({
  name: "ArticleRenderer",
  components: { img: ProseImg, pre: CodePre },
});
