import { buildTagsDetail } from "./query.js";

export async function collectMessagesFromList(list, limit, logger) {
  const messages = [];
  let batch = list;
  let batchIndex = 0;
  if (logger) {
    logger("collectMessagesFromList start", {
      listId: list?.id || null,
      initialCount: list?.messages?.length || 0,
      limit
    });
  }
  while (batch && batch.messages && messages.length < limit) {
    batchIndex += 1;
    if (logger) {
      logger("collectMessagesFromList batch", {
        batchIndex,
        batchId: batch?.id || null,
        batchCount: batch.messages.length,
        totalCollected: messages.length
      });
    }
    for (const msg of batch.messages) {
      messages.push(msg);
      if (messages.length >= limit) break;
    }
    if (messages.length >= limit || !batch.id) break;
    batch = await browser.messages.continueList(batch.id);
  }
  if (logger) {
    logger("collectMessagesFromList done", {
      totalCollected: messages.length,
      lastBatchId: batch?.id || null
    });
  }
  return messages;
}

export async function getNewestMessages({ folderId, limit, tagKeys = [], logger, sortByDate = false } = {}) {
  if (!folderId || !limit) return [];
  let list;
  if (logger) {
    logger("getNewestMessages start", {
      folderId,
      limit,
      hasQuery: Boolean(browser.messages.query)
    });
  }
  if (browser.messages.query) {
    try {
      const queryInfo = {
        folderId
      };
      const tagsDetail = buildTagsDetail(tagKeys);
      if (tagsDetail) {
        queryInfo.tags = tagsDetail;
      }
      if (logger) {
        logger("messages.query start", queryInfo);
      }
      list = await browser.messages.query(queryInfo);
    } catch (error) {
      if (logger) {
        logger("messages.query failed, falling back to list", error);
      }
    }
  }

  if (!list) {
    if (logger) {
      logger("messages.list start", { folderId });
    }
    list = await browser.messages.list(folderId);
  }

  const messages = await collectMessagesFromList(list, limit, logger);
  if (logger) {
    logger("getNewestMessages result", {
      count: messages.length,
      sample: messages.slice(0, 3).map(msg => ({
        id: msg.id,
        subject: msg.subject,
        date: msg.date,
        read: msg.read
      }))
    });
  }
  if (sortByDate) {
    return messages.sort((a, b) => (b.date || 0) - (a.date || 0)).slice(0, limit);
  }
  return messages;
}
