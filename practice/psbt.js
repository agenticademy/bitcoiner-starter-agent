// Stands in for src/psbt.js: building a transaction needs a real node to find the coins.
import { NodeError } from '../src/nodes.js';
export const draftSay = null, draftText = null;
export const buildTransaction = async () => { throw new NodeError('This practice version has no real coins to look up. In your own dashboard I build the transaction, and you sign it in your own wallet.'); };
