# @headless-lms/adapter-body-markdown

Markdown implementation of the `BodyParser` port from `@headless-lms/core/shared/ports`.
It reads a post body as GitHub-flavoured Markdown and returns its plain text, the people
it mentions and the files it shows. An image or link whose URL is `asset:<id>` names a
file.

```ts
import { MarkdownBodyParser } from "@headless-lms/adapter-body-markdown";

const container = await createContainer(config, {
  adapters: {
    bodyParser: new MarkdownBodyParser(),
  },
});
```

Without it the server uses `PlainBodyParser` from `@headless-lms/adapter-defaults/body`,
which reads the body as plain text and finds no images.
