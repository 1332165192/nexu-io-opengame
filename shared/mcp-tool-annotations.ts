export const destructiveActionAnnotations = {
  readOnlyHint: false,
  destructiveHint: true,
  idempotentHint: false,
  openWorldHint: false,
};

export const externalReleaseAnnotations = {
  ...destructiveActionAnnotations,
  openWorldHint: true,
};
