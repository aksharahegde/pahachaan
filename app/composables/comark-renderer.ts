import { defineMarkdownDocumentComponent } from "@comark/vue";
import ProseImg from "~/components/content/ProseImg.vue";

export const ArticleRenderer = defineMarkdownDocumentComponent({
  name: "ArticleRenderer",
  components: { img: ProseImg },
});
