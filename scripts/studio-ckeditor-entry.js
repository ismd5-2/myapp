import {
  ClassicEditor,
  Essentials,
  Paragraph,
  Heading,
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Code,
  Link,
  List,
  ListProperties,
  BlockQuote,
  CodeBlock,
  FontFamily,
  FontSize,
  FontColor,
  FontBackgroundColor,
  Alignment,
  Table,
  TableToolbar,
  TableProperties,
  TableCellProperties,
  ImageBlock,
  ImageInline,
  ImageCaption,
  ImageResize,
  ImageStyle,
  ImageTextAlternative,
  ImageToolbar,
  ImageInsertViaUrl,
  ImageUpload,
  ButtonView,
  Indent,
  IndentBlock,
  GeneralHtmlSupport,
  RemoveFormat,
  HorizontalLine,
  FindAndReplace,
  SpecialCharacters,
  SpecialCharactersEssentials,
  Autoformat,
  TextTransformation,
  SourceEditing,
  ShowBlocks,
  WordCount
} from "ckeditor5";
import translations from "ckeditor5/translations/vi.js";
import DOMPurify from "dompurify";
import "ckeditor5/ckeditor5.css";

const ATTRIBUTES = [
  "id",
  "class",
  "title",
  "href",
  "src",
  "alt",
  "width",
  "height",
  "loading",
  "target",
  "rel",
  "aria-label",
  "role",
  "colspan",
  "rowspan",
  "style"
];
export function cleanContent(html) {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_TAGS: ["section", "article", "header", "footer", "main", "nav"],
    ALLOWED_ATTR: ATTRIBUTES,
    FORBID_TAGS: ["script", "style", "iframe", "object", "embed", "form", "input", "textarea", "select", "button"],
    ALLOW_DATA_ATTR: false
  });
}
export async function createRichEditor(
  element,
  { language = "en", licenseKey = "GPL", upload, onChange, readOnly = false, profile = "studio", attachments } = {}
) {
  const basic = profile === "simple";
  const ticket = basic || profile === "ticket";
  const basePlugins = [Essentials, Paragraph, Bold, Italic, Link, List, Autoformat, TextTransformation];
  const imagePlugins = [
    ImageBlock,
    ImageInline,
    ImageCaption,
    ImageResize,
    ImageStyle,
    ImageTextAlternative,
    ImageToolbar,
    ImageInsertViaUrl
  ];
  function uploads(editor) {
    editor.plugins.get("FileRepository").createUploadAdapter = loader => {
      let controller = new AbortController();
      return {
        upload: async () => {
          const file = await loader.file;
          if (!file || !/^image\/(?:png|jpeg|gif|webp|avif)$/i.test(file.type))
            throw new Error("Unsupported image type");
          return { default: await upload(file, controller.signal) };
        },
        abort: () => controller.abort()
      };
    };
  }
  function supportAttachments(editor) {
    editor.ui.componentFactory.add("supportAttachment", locale => {
      const button = new ButtonView(locale);
      button.set({ label: attachments.label, withText: true, tooltip: true });
      button.on("execute", attachments.open);
      return button;
    });
  }
  const editor = await ClassicEditor.create(element, {
    licenseKey,
    language,
    translations: language === "vi" ? [translations] : [],
    plugins: basic
      ? basePlugins
      : [
          ...basePlugins,
          Heading,
          Underline,
          Strikethrough,
          Code,
          ListProperties,
          BlockQuote,
          CodeBlock,
          FontFamily,
          FontSize,
          FontColor,
          FontBackgroundColor,
          Alignment,
          Table,
          TableToolbar,
          TableProperties,
          TableCellProperties,
          ...(ticket ? [] : imagePlugins),
          ...(profile === "studio" || upload ? [ImageUpload] : []),
          GeneralHtmlSupport,
          ...(profile !== "studio" ? [Indent, IndentBlock] : []),
          RemoveFormat,
          HorizontalLine,
          FindAndReplace,
          SpecialCharacters,
          SpecialCharactersEssentials,
          SourceEditing,
          ShowBlocks,
          WordCount
        ],
    extraPlugins: [...(profile === "studio" || upload ? [uploads] : []), ...(attachments ? [supportAttachments] : [])],
    toolbar: {
      shouldNotGroupWhenFull: false,
      items: basic
        ? [
            "undo",
            "redo",
            "|",
            "bold",
            "italic",
            "link",
            "bulletedList",
            "numberedList",
            ...(attachments ? ["|", "supportAttachment"] : [])
          ]
        : [
            "undo",
            "redo",
            "|",
            "heading",
            "|",
            "bold",
            "italic",
            "underline",
            "strikethrough",
            "removeFormat",
            "|",
            "fontFamily",
            "fontSize",
            "fontColor",
            "fontBackgroundColor",
            "|",
            "link",
            ...(profile === "studio" || upload ? ["uploadImage"] : []),
            ...(ticket ? [] : ["insertImageViaUrl"]),
            ...(attachments ? ["supportAttachment"] : []),
            "insertTable",
            "blockQuote",
            "codeBlock",
            "horizontalLine",
            "specialCharacters",
            "|",
            "bulletedList",
            "numberedList",
            "outdent",
            "indent",
            "alignment",
            "|",
            "findAndReplace",
            "showBlocks",
            "sourceEditing"
          ]
    },
    table: { contentToolbar: ["tableColumn", "tableRow", "mergeTableCells", "tableProperties", "tableCellProperties"] },
    image: {
      toolbar: [
        "imageTextAlternative",
        "toggleImageCaption",
        "imageStyle:inline",
        "imageStyle:block",
        "imageStyle:side",
        "resizeImage"
      ],
      upload: { types: ["png", "jpeg", "gif", "webp", "avif"] }
    },
    link: { addTargetToExternalLinks: true, defaultProtocol: "https://" },
    htmlSupport: {
      allow: [
        {
          name: ticket
            ? /^(?:span|p|h[2-6]|a|figure|figcaption|table|thead|tbody|tr|th|td|ul|ol|li|blockquote|pre|code|hr|br)$/
            : /^(?:div|section|article|header|footer|main|nav|span|p|h[1-6]|a|img|figure|figcaption|table|thead|tbody|tr|th|td|ul|ol|li|blockquote|pre|code|hr|br)$/,
          attributes: ATTRIBUTES,
          classes: true,
          styles: true
        }
      ]
    }
  });
  if (readOnly) editor.enableReadOnlyMode("studio-permission");
  editor.model.document.on("change:data", () => onChange?.(editor.getData()));
  return editor;
}
