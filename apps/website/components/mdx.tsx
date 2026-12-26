import defaultMdxComponents from "fumadocs-ui/mdx";
import { Step, Steps } from "fumadocs-ui/components/steps";
import { Tab, Tabs } from "fumadocs-ui/components/tabs";
import { Fragment, type ComponentProps } from "react";
import type { MDXComponents } from "mdx/types";
import { PermissionMatrix } from "@/components/mcp/permission-matrix";
import { ToolCatalogue } from "@/components/mcp/tool-catalogue";
import { VideoPricingCalculator } from "./video-pricing";

function InlineCode({ children, ...props }: ComponentProps<"code">) {
  return (
    <code {...props}>
      {typeof children === "string"
        ? children.split(/(?<=[_/])/).map((part, index) => (
            <Fragment key={index}>
              {index > 0 && <wbr />}
              {part}
            </Fragment>
          ))
        : children}
    </code>
  );
}

export function getMDXComponents(components?: MDXComponents) {
  return {
    ...defaultMdxComponents,
    code: InlineCode,
    Step,
    Steps,
    Tab,
    Tabs,
    PermissionMatrix,
    ToolCatalogue,
    VideoPricingCalculator,
    ...components,
  } satisfies MDXComponents;
}
