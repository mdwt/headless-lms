"use client";

import { CaptionPlugin } from "@platejs/caption/react";
import {
  AudioPlugin,
  FilePlugin,
  type FileSize,
  ImagePlugin,
  MediaEmbedPlugin,
  PlaceholderPlugin,
  VideoPlugin,
} from "@platejs/media/react";
import { KEYS } from "platejs";

import { MediaAudioElement } from "../../ui/media-audio-node";
import { MediaEmbedElement } from "../../ui/media-embed-node";
import { MediaFileElement } from "../../ui/media-file-node";
import { ImageElement } from "../../ui/media-image-node";
import { PlaceholderElement } from "../../ui/media-placeholder-node";
import { ImagePreview } from "../../ui/media-preview-dialog";
import { MediaUploadToast } from "../../ui/media-upload-toast";
import { MediaVideoElement } from "../../ui/media-video-node";

import { MediaPastePlugin } from "./media-paste";

const UNLIMITED_FILE_SIZE = `${Number.MAX_SAFE_INTEGER}B` as FileSize;

export const MediaKit = [
  MediaPastePlugin,
  PlaceholderPlugin.configure({
    options: {
      maxFileCount: Number.POSITIVE_INFINITY,
      uploadConfig: {
        ...PlaceholderPlugin.options.uploadConfig,
        video: {
          maxFileCount: Number.POSITIVE_INFINITY,
          maxFileSize: UNLIMITED_FILE_SIZE,
          mediaType: KEYS.video,
        },
      },
    },
    render: {
      afterEditable: MediaUploadToast,
      node: PlaceholderElement,
    },
  }),
  ImagePlugin.configure({
    options: { disableUploadInsert: true },
    render: {
      afterEditable: ImagePreview,
      node: ImageElement,
    },
  }),
  MediaEmbedPlugin.withComponent(MediaEmbedElement),
  VideoPlugin.withComponent(MediaVideoElement),
  AudioPlugin.withComponent(MediaAudioElement),
  FilePlugin.withComponent(MediaFileElement),
  CaptionPlugin.configure({
    options: {
      query: {
        allow: [KEYS.img, KEYS.video, KEYS.audio, KEYS.mediaEmbed],
      },
    },
  }),
];
