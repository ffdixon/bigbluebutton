import { gql } from '@apollo/client';

export interface CurrentPageLinksResponse {
  pres_page_links: Array<{
    pageId: string;
    linksJson: unknown;
  }>;
}

export const CURRENT_PAGE_LINKS_SUBSCRIPTION = gql`
  subscription CurrentPageLinks {
    pres_page_links(where: { isCurrentPage: { _eq: true } }) {
      pageId
      linksJson
    }
  }
`;

export default CURRENT_PAGE_LINKS_SUBSCRIPTION;
