"use client";

import { useDraggable } from "@platejs/dnd";
import { parseTwitterUrl, parseVideoUrl } from "@platejs/media";
import { useMediaState } from "@platejs/media/react";
import { ResizableProvider, useResizableValue } from "@platejs/resizable";
import { PlateElement, type PlateElementProps, useEditorMounted, withHOC } from "platejs/react";
import LiteYouTubeEmbed from "react-lite-youtube-embed";
import ReactPlayer from "react-player";

import type { AssetLink, AssetLinkStatus } from "@headless-lms/editor";

import { useAssetLink } from "../hooks/use-asset-links";
import { cn } from "../lib/utils";

import { Caption, CaptionTextarea } from "./caption";
import { MediaToolbar } from "./media-toolbar";
import { AuthoredVideoStatus } from "./media-video-authoring";
import { onVideoKeyDown, onVideoPaste } from "./media-video-editing";
import { MediaVideoPlayer } from "./media-video-player";
import { mediaResizeHandleVariants, Resizable, ResizeHandle } from "./resize-handle";

export const MediaVideoElement = withHOC(
  ResizableProvider,
  function MediaVideoElement(props: PlateElementProps) {
    const {
      align = "center",
      embed,
      isUpload,
      isYoutube,
      name,
      readOnly,
      unsafeUrl,
    } = useMediaState({
      urlParsers: [parseTwitterUrl, parseVideoUrl],
    });
    const { assetId, delivery, status } = props.element as {
      assetId?: unknown;
      delivery?: "file" | "hls";
      status?: AssetLinkStatus;
    };
    const served = useAssetLink(typeof assetId === "string" ? assetId : undefined);
    const link: Partial<AssetLink> = unsafeUrl
      ? { url: unsafeUrl, delivery }
      : (served ?? { url: null, status });
    const block = { editor: props.editor, element: props.element, readOnly };
    const width = useResizableValue("width");

    const isEditorMounted = useEditorMounted();

    const isTweet = true;

    const { isDragging, handleRef } = useDraggable({
      element: props.element,
    });

    return (
      <PlateElement className="py-2.5" {...props}>
        <figure className="relative m-0 cursor-default" contentEditable={false}>
          <Resizable
            align={align}
            className={cn(isDragging && "opacity-50")}
            options={{
              align,
              maxWidth: isTweet ? 550 : "100%",
              minWidth: isTweet ? 300 : 100,
              readOnly,
            }}
          >
            <div className="group/media">
              <ResizeHandle
                className={mediaResizeHandleVariants({ direction: "left" })}
                options={{ direction: "left" }}
              />

              <ResizeHandle
                className={mediaResizeHandleVariants({ direction: "right" })}
                options={{ direction: "right" }}
              />

              {!isUpload && isYoutube && (
                <div ref={handleRef}>
                  <LiteYouTubeEmbed
                    id={embed!.id!}
                    title="youtube"
                    wrapperClass={cn(
                      "aspect-video rounded-sm",
                      // focused && selected && 'ring-2 ring-ring ring-offset-2',
                      "relative block cursor-pointer bg-black bg-center bg-cover [contain:content]",
                      "[&.lyt-activated]:before:absolute [&.lyt-activated]:before:top-0 [&.lyt-activated]:before:h-[60px] [&.lyt-activated]:before:w-full [&.lyt-activated]:before:bg-top [&.lyt-activated]:before:bg-repeat-x [&.lyt-activated]:before:pb-[50px] [&.lyt-activated]:before:[transition:all_0.2s_cubic-bezier(0,_0,_0.2,_1)]",
                      "[&.lyt-activated]:before:bg-[url(data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAADGCAYAAAAT+OqFAAAAdklEQVQoz42QQQ7AIAgEF/T/D+kbq/RWAlnQyyazA4aoAB4FsBSA/bFjuF1EOL7VbrIrBuusmrt4ZZORfb6ehbWdnRHEIiITaEUKa5EJqUakRSaEYBJSCY2dEstQY7AuxahwXFrvZmWl2rh4JZ07z9dLtesfNj5q0FU3A5ObbwAAAABJRU5ErkJggg==)]",
                      'after:block after:pb-[var(--aspect-ratio)] after:content-[""]',
                      "[&_>_iframe]:absolute [&_>_iframe]:top-0 [&_>_iframe]:left-0 [&_>_iframe]:size-full",
                      "[&_>_.lty-playbtn]:z-1 [&_>_.lty-playbtn]:h-[46px] [&_>_.lty-playbtn]:w-[70px] [&_>_.lty-playbtn]:rounded-[14%] [&_>_.lty-playbtn]:bg-[#212121] [&_>_.lty-playbtn]:opacity-80 [&_>_.lty-playbtn]:[transition:all_0.2s_cubic-bezier(0,_0,_0.2,_1)]",
                      "[&:hover_>_.lty-playbtn]:bg-[red] [&:hover_>_.lty-playbtn]:opacity-100",
                      '[&_>_.lty-playbtn]:before:border-[transparent_transparent_transparent_#fff] [&_>_.lty-playbtn]:before:border-y-[11px] [&_>_.lty-playbtn]:before:border-r-0 [&_>_.lty-playbtn]:before:border-l-[19px] [&_>_.lty-playbtn]:before:content-[""]',
                      "[&_>_.lty-playbtn]:absolute [&_>_.lty-playbtn]:top-1/2 [&_>_.lty-playbtn]:left-1/2 [&_>_.lty-playbtn]:[transform:translate3d(-50%,-50%,0)]",
                      "[&_>_.lty-playbtn]:before:absolute [&_>_.lty-playbtn]:before:top-1/2 [&_>_.lty-playbtn]:before:left-1/2 [&_>_.lty-playbtn]:before:[transform:translate3d(-50%,-50%,0)]",
                      "[&.lyt-activated]:cursor-[unset]",
                      "[&.lyt-activated]:before:pointer-events-none [&.lyt-activated]:before:opacity-0",
                      "[&.lyt-activated_>_.lty-playbtn]:pointer-events-none [&.lyt-activated_>_.lty-playbtn]:opacity-0!",
                    )}
                  />
                </div>
              )}

              {/* TODO: Lazy load */}
              {typeof assetId === "string" && isEditorMounted && (
                <div
                  onKeyDown={(event) => onVideoKeyDown(block, event)}
                  onPaste={(event) => onVideoPaste(block, event)}
                >
                  {!link.url && link.status && link.status !== "ready" ? (
                    <AuthoredVideoStatus {...link} />
                  ) : (
                    <MediaVideoPlayer
                      assetId={assetId}
                      delivery={link.delivery ?? undefined}
                      name={name}
                      url={link.url ?? undefined}
                    />
                  )}
                </div>
              )}

              {isUpload && typeof assetId !== "string" && isEditorMounted && (
                <div ref={handleRef}>
                  <ReactPlayer controls height="100%" src={unsafeUrl} width="100%" />
                </div>
              )}

              <MediaToolbar />
            </div>
          </Resizable>

          <Caption align={align} style={{ width }}>
            <CaptionTextarea placeholder="Write a caption..." readOnly={readOnly} />
          </Caption>
        </figure>
        {props.children}
      </PlateElement>
    );
  },
);
