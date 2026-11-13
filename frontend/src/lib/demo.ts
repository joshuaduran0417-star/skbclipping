/** Portrait-based sample previews shared by the landing page and /demo. */
export const DEMO_SOURCE = {
  title: "SKUBI CLIPPING creator preview",
};

export interface DemoClip {
  id: string;
  src: string;
  poster: string;
  hook: string;
  range: string;
  /** Start of the moment in the source video, for timestamped links. */
  startSeconds: number;
  /** Length of the full generated clip. */
  duration: string;
  /** Length of the web preview in public/clips. */
  previewSeconds: number;
}

export const DEMO_CLIPS: DemoClip[] = [
  {
    id: "publish-every-monday",
    src: "/clips/creator-preview-1.mp4",
    poster: "/clips/creator-preview-1.jpg",
    hook: "A standout moment, ready to share",
    range: "00:11 – 01:06",
    startSeconds: 11,
    duration: "0:55",
    previewSeconds: 9,
  },
  {
    id: "views-nobody-remembered",
    src: "/clips/creator-preview-2.mp4",
    poster: "/clips/creator-preview-2.jpg",
    hook: "Another highlight, ready to share",
    range: "01:25 – 02:18",
    startSeconds: 85,
    duration: "0:53",
    previewSeconds: 7,
  },
];

/** Date the demo clips were committed; used for structured data. */
export const DEMO_PUBLISHED_AT = "2026-10-11";
