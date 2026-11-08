import {
  BlockNoteSchema,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  type Extension,
  type ExtensionFactoryInstance,
} from "@blocknote/core";
import { getHeadingPrefix } from "@/lib/heading-prefix";

const HEADING_LEVELS = [1, 2, 3, 4, 5, 6] as const;

type HeadingInputRule = NonNullable<Extension["inputRules"]>[number];

function createHeadingInputRules(): HeadingInputRule[] {
  return HEADING_LEVELS.map((level) => ({
    find: new RegExp(`^(#{${level}})\\s$`),
    replace: ({ match }) => ({
      type: "heading",
      props: { level: match[1].length, isToggleable: false },
      content: getHeadingPrefix(match[1].length),
    }),
  }));
}

const defaultHeadingBlockSpec = createHeadingBlockSpec();
const defaultHeadingShortcuts = defaultHeadingBlockSpec.extensions?.[0];

if (typeof defaultHeadingShortcuts !== "function") {
  throw new Error(
    "BlockNote's heading shortcuts extension is not available; headings cannot keep their # prefix.",
  );
}

const headingShortcutsFactory: ExtensionFactoryInstance = (context) => ({
  ...defaultHeadingShortcuts(context),
  inputRules: createHeadingInputRules(),
});

const headingBlockSpec: typeof defaultBlockSpecs.heading = {
  ...defaultHeadingBlockSpec,
  extensions: [headingShortcutsFactory],
};

export const entryEditorSchema = BlockNoteSchema.create({
  blockSpecs: {
    ...defaultBlockSpecs,
    heading: headingBlockSpec,
  },
});
