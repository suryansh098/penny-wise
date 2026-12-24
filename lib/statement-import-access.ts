export function canReviewStatementImport(userId: string) {
  return (process.env.PENNYWISE_IMPORT_PILOT_USER_IDS ?? "").split(",")
    .some((id) => id.trim() !== "" && id.trim() === userId);
}
