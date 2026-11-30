// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-nocheck
"use client";

import React from 'react';
import { useAppState } from './app-provider';
import { NewsArticleCard } from './news-article-card';
import { AppImage, Button, SeniorNetPage } from './ui';
import styles from "./news-app.module.css";

/**
 * Headlines first, the article on tap.
 *
 * Every article used to render in full, one after another: twelve screens of
 * scrolling at the default text size, and to reach the fifth report you had to
 * travel past four complete ones. A list answers the question the person
 * actually arrives with -- what happened today -- and reading one report is a
 * separate, deliberate step.
 */
export function NewsScreen() {
  const { news, isOnline, refreshNews, t } = useAppState();
  const articles = news?.items || [];
  const [openId, setOpenId] = React.useState(null);

  // Derived, not stored: if a reload drops the article being read, this goes
  // back to null on its own and the list comes back. No effect needed.
  const openArticle = articles.find((article) => article.id === openId) || null;

  return (
    <SeniorNetPage
      title={t('news.title')}
      subtitle={openArticle ? openArticle.source : t('news.subtitle')}
      tone="green"
      secondaryActions={
        openArticle ? (
          <Button variant="primary" onClick={() => setOpenId(null)}>
            {t('news.backToList')}
          </Button>
        ) : (
          <Button onClick={refreshNews} disabled={!isOnline && !news?.updatedAt}>
            {t('news.reload')}
          </Button>
        )
      }
    >
      <div className={styles.scope}>
        <div className="news-app-shell">
          {news?.error && (
            <div className="news-app-warning">
              {t('news.errors.unavailable')}
            </div>
          )}

          {openArticle ? (
            <div className="news-grid">
              <NewsArticleCard article={openArticle} />
              {/* Repeated at the foot: on the kiosk there is no browser Back,
                  and the header is a long way up after a full report. */}
              <Button variant="primary" size="lg" onClick={() => setOpenId(null)}>
                {t('news.backToList')}
              </Button>
            </div>
          ) : !articles.length ? (
            <div className="news-app-warning">{t('news.empty')}</div>
          ) : (
            <>
              <p className="news-list-lead">{t('news.listLead')}</p>
              <ul className="news-list">
                {articles.map((article) => (
                  <li key={article.id}>
                    <button
                      type="button"
                      className="news-list-item"
                      onClick={() => setOpenId(article.id)}
                    >
                      {article.imageDataUrl || article.image ? (
                        <span className="news-list-thumb">
                          <AppImage
                            src={article.imageDataUrl || article.image}
                            alt=""
                            fill
                            sizes="12rem"
                          />
                        </span>
                      ) : null}
                      <span className="news-list-text">
                        <span className="news-list-source">{article.source}</span>
                        <span className="news-list-title">{article.title}</span>
                      </span>
                      <span className="news-list-open" aria-hidden="true">
                        {t('news.openArticle')}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
    </SeniorNetPage>
  );
}
