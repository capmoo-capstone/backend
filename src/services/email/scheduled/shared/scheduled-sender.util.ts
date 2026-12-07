export type SenderOptions = {
  allowedEmails?: ReadonlySet<string>;
};

export const normalizeEmail = (value: string) => value.trim().toLowerCase();

export const isAllowedEmail = (
  email: string,
  allowedEmails?: ReadonlySet<string>
) => !allowedEmails || allowedEmails.has(normalizeEmail(email));

export const filterAllowed = <T extends { email: string }>(
  recipients: T[],
  allowedEmails?: ReadonlySet<string>
) => recipients.filter((r) => isAllowedEmail(r.email, allowedEmails));

export const dedupeRecipientsByEmail = <T extends { email: string }>(
  recipients: T[]
) => {
  const seen = new Set<string>();
  return recipients.filter((recipient) => {
    const key = normalizeEmail(recipient.email);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

export const isUniqueConstraintError = (error: unknown) =>
  Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
