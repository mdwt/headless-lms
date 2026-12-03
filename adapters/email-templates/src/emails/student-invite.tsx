import type { EmailTemplateParams, TemplateContext } from "@headless-lms/core/types";
import { EmailButton, Layout, Paragraph, PREVIEW_CTX, senderName } from "./layout.js";

type Params = EmailTemplateParams["studentInvite"];

export const subject = (ctx: TemplateContext, _params: Params) =>
  `You're invited to ${senderName(ctx)}`;

export default function StudentInvite({ ctx, params }: { ctx: TemplateContext; params: Params }) {
  return (
    <Layout ctx={ctx} heading="Welcome">
      <Paragraph>
        {params.studentName ? `Hi ${params.studentName}, you've` : "You've"} been invited to{" "}
        {senderName(ctx)}. Create your account to get started.
      </Paragraph>
      <EmailButton href={params.inviteUrl}>Create your account</EmailButton>
      <Paragraph>This invitation link is personal — please don't forward it.</Paragraph>
    </Layout>
  );
}

StudentInvite.PreviewProps = {
  ctx: PREVIEW_CTX,
  params: {
    inviteUrl: "http://localhost:8002/welcome?token=demo",
    studentName: "Sam",
  },
};
