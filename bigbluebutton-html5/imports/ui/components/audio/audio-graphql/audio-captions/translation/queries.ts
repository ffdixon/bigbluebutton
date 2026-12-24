import { gql } from '@apollo/client';

export interface RequestedCaptionLocalesResponse {
  user: Array<{
    captionLocale: string;
  }>;
}

// The caption languages the participants chose, each once
export const GET_REQUESTED_CAPTION_LOCALES = gql`
  subscription RequestedCaptionLocales {
    user(
      distinct_on: captionLocale,
      order_by: { captionLocale: asc },
      where: { captionLocale: { _neq: "" } }
    ) {
      captionLocale
    }
  }
`;

export default GET_REQUESTED_CAPTION_LOCALES;
