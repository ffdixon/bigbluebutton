import { gql } from '@apollo/client';

export interface RequestedCaptionLocalesResponse {
  caption_requestedLocales: Array<{
    locale: string;
  }>;
}

// The caption languages the participants chose, each once. Unlike the users, a viewer can read
// them when the users list is hidden
export const GET_REQUESTED_CAPTION_LOCALES = gql`
  subscription RequestedCaptionLocales {
    caption_requestedLocales(order_by: { locale: asc }) {
      locale
    }
  }
`;

export default GET_REQUESTED_CAPTION_LOCALES;
