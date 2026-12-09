import type { components } from './schema.gen'

type S = components['schemas']

// Friendly aliases for generated schema types. Regenerate with `pnpm run gen:api`.
export type AuditEntry = S['AuditEntry']
export type AuthConfig = S['AuthConfig']
export type SessionBody = S['SessionBody']
export type SessionUser = S['SessionUser']
export type AuthSession = S['Session']
export type OIDCLink = S['OIDCLink']
export type PermissionInfo = S['PermissionInfo']
export type Token = S['Token']
export type OAuthGrant = S['OAuthGrant']
export type OAuthClient = S['OAuthClient']
export type OAuthClientCreated = S['OAuthClientCreated']
export type TokenCreated = S['TokenCreated']
export type User = S['User']
export type TOTPEnrollment = S['TOTPEnrollment']

// Views, items, labels and attachments (docs/contracts/core-api.md).
export type View = S['View']
export type ViewInput = S['ViewInput']
export type ViewLayout = View['layout']
export type Folder = S['Folder']
export type FolderInput = S['FolderInput']
export type FolderDeleted = S['FolderDeleted']
export type FolderRef = S['FolderRef']
export type Arranged = S['Arranged']
export type Item = S['Item']
export type ItemStatus = Item['status']
export type ItemSource = Item['source']
export type Place = NonNullable<Item['place']>
export type CreateItemInput = S['CreateItemInput']
export type PatchItemInput = S['PatchItemInput']
export type Attachment = S['Attachment']
export type AttachmentKind = Attachment['kind']
export type LabelKey = S['LabelKey']
export type LabelKeyType = LabelKey['type']
export type LabelValue = S['LabelValue']
export type LabelColor = Exclude<NonNullable<LabelValue['color']>, ''>
export type LabelFacet = S['LabelFacet']
export type TagCount = S['TagCount']
export type MentionCount = S['MentionCount']

export interface Page<T> {
  items: T[]
  next_cursor?: string
}
