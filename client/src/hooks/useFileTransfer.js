import { useCallback, useEffect, useRef, useState } from 'react';
import FileTransfer from '../lib/fileTransfer.js';

const EMPTY = { outgoing: [], incoming: [] };

// React wrapper around FileTransfer (see lib/fileTransfer.js).
// Returns { outgoing, incoming, sendFiles(files, targetId), cancel(id), clearFinished(), markSeen() }
// Phase 30: roomKey (CryptoKey) encrypts every file chunk and the file details.
// Call it after usePeers: it needs getOpenChannels, onData and the peers list from there.
export default function useFileTransfer({ enabled, getOpenChannels, onData, peers, roomKey }) {
  const [state, setState] = useState(EMPTY);
  const transferRef = useRef(null);
  const keyRef = useRef(roomKey); // always the latest key, without recreating the transfer
  keyRef.current = roomKey;

  useEffect(() => {
    if (!enabled) return undefined;
    const transfer = new FileTransfer({
      getChannels: getOpenChannels,
      getKey: () => keyRef.current,
      onChange: setState,
    });
    transferRef.current = transfer;
    const unsubscribe = onData((message) => transfer.handleData(message));
    return () => {
      unsubscribe();
      transfer.destroy();
      transferRef.current = null;
      setState(EMPTY);
    };
  }, [enabled, getOpenChannels, onData]);

  // A sender that disconnected will never finish its file
  useEffect(() => {
    if (!transferRef.current) return;
    transferRef.current.syncPeers(peers.filter((p) => p.channelState === 'open').map((p) => p.socketId));
  }, [peers]);

  const sendFiles = useCallback(
    (files, targetId) =>
      transferRef.current ? transferRef.current.sendFiles(files, targetId) : { errors: ['Not connected yet'] },
    []
  );
  const cancel = useCallback((id) => transferRef.current && transferRef.current.cancel(id), []);
  const clearFinished = useCallback(() => transferRef.current && transferRef.current.clearFinished(), []);

  const markSeen = useCallback(() => transferRef.current && transferRef.current.markSeen(), []);

  return { outgoing: state.outgoing, incoming: state.incoming, sendFiles, cancel, clearFinished, markSeen };
}
