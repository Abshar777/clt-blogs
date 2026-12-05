// Loaded only on the client (via dynamic ssr:false in rich-text-editor.tsx).
// Quill and quill-table-better touch `document` at import time, so they must
// never be imported during SSR.
import ReactQuill, { Quill } from "react-quill-new";
import QuillTableBetter from "quill-table-better";
import "react-quill-new/dist/quill.snow.css";
import "quill-table-better/dist/quill-table-better.css";

// Register the table module once. Quill.register is idempotent with overwrite.
Quill.register(
  {
    "modules/table-better": QuillTableBetter,
  },
  true,
);

interface RichTextEditorInnerProps {
  value: string;
  onChange: (value: string) => void;
}

// Quill's default uploader inlines images as base64 in the HTML, which made
// posts over 1MB and broke caching on the public site. Upload to R2 instead and
// insert the URL. Covers the toolbar image button, drag-drop and pasted files.
// (Pasted HTML that already holds data: images is converted on save by the API.)
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

async function uploadImage(file: File): Promise<string> {
  const body = new FormData();
  body.append("file", file);
  const res = await fetch("/api/upload", { method: "POST", body });
  const data = await res.json().catch(() => null);
  if (!res.ok || !(data?.url || data?.secure_url)) {
    throw new Error(data?.error || "Image upload failed");
  }
  return data.url || data.secure_url;
}

async function handleImageUpload(
  this: { quill: InstanceType<typeof Quill> },
  range: { index: number; length: number },
  files: File[],
) {
  const quill = this.quill;
  let index = range.index;
  if (range.length) quill.deleteText(range.index, range.length, "user");
  for (const file of files) {
    try {
      const url = await uploadImage(file);
      quill.insertEmbed(index, "image", url, "user");
      index += 1;
    } catch (err) {
      alert(
        `Could not upload "${file.name}": ${err instanceof Error ? err.message : "upload failed"}`,
      );
    }
  }
  quill.setSelection(index, 0, "silent");
}

const modules = {
  uploader: {
    mimetypes: IMAGE_TYPES,
    handler: handleImageUpload,
  },
  // Disable Quill's built-in (unusable) table module; table-better replaces it.
  table: false,
  toolbar: [
    [{ header: [1, 2, 3, false] }],
    ["bold", "italic", "underline", "strike"],
    ["blockquote", "code-block"],
    [{ list: "ordered" }, { list: "bullet" }],
    [{ indent: "-1" }, { indent: "+1" }],
    ["link", "image"],
    [{ align: [] }],
    [{ color: [] }, { background: [] }],
    ["table-better"],
    ["clean"],
  ],
  "table-better": {
    language: "en_US",
    menus: ["column", "row", "merge", "table", "cell", "wrap", "copy", "delete"],
    toolbarTable: true,
  },
  keyboard: {
    bindings: QuillTableBetter.keyboardBindings,
  },
};

const formats = [
  "header",
  "bold",
  "italic",
  "underline",
  "strike",
  "blockquote",
  "code-block",
  "list",
  "bullet",
  "indent",
  "link",
  "image",
  "align",
  "color",
  "background",
  // table-better formats
  "table",
  "table-better",
  "table-cell-block",
  "table-th-block",
];

export default function RichTextEditorInner({
  value,
  onChange,
}: RichTextEditorInnerProps) {
  return (
    <div className="bg-zinc-950 rounded-xl border border-zinc-800 focus-within:border-primary/50 transition-colors overflow-hidden">
      <ReactQuill
        value={value}
        onChange={onChange}
        modules={modules}
        formats={formats}
        theme="snow"
        placeholder="Write the content here. Use Heading 2 for each section — those become the contents list on a guide page."
        className="text-zinc-200"
      />
    </div>
  );
}
