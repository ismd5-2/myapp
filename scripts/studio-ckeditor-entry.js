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
  { language = "en", licenseKey = "GPL", upload, onChange, readOnly = false } = {}
) {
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
  const editor = await ClassicEditor.create(element, {
    licenseKey,
    language,
    translations: language === "vi" ? [translations] : [],
    plugins: [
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
    ],
    extraPlugins: [uploads],
    toolbar: {
      shouldNotGroupWhenFull: false,
      items: [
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
        "uploadImage",
        "insertImageViaUrl",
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
          name: /^(?:div|section|article|header|footer|main|nav|span|p|h[1-6]|a|img|figure|figcaption|table|thead|tbody|tr|th|td|ul|ol|li|blockquote|pre|code|hr|br)$/,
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
