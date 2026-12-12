import React, { useCallback, useEffect, useState } from 'react';
import {
  ChevronRight,
  Download,
  Edit3,
  File as FileIcon,
  Folder,
  FolderPlus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiDownload, apiRequest, formatBytes } from '../api';
import { FileEntry } from '../types';
import { ErrorBanner, Spinner, useToast } from './FeedbackUI';

interface FileManagerViewProps {
  token: string;
  allowUploads: boolean;
  maxUploadMb: number;
}

export function FileManagerView({ token, allowUploads, maxUploadMb }: FileManagerViewProps) {
  const { notify } = useToast();
  const [currentPath, setCurrentPath] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<FileEntry[]>([]);
  const [sharedDir, setSharedDir] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ path: currentPath, q: search }).toString();
      const data = await apiRequest<{ items: FileEntry[]; sharedDir: string }>(
        `/api/files?${qs}`,
        token
      );
      setItems(data.items);
      setSharedDir(data.sharedDir);
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to read shared directory.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setLoading(false);
    }
  }, [currentPath, search, token, notify]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append('path', currentPath);
      fd.append('file', file);
      await apiRequest('/api/files/upload', token, {
        method: 'POST',
        body: fd,
        timeoutMs: 60000,
      });
      notify(`Uploaded "${file.name}"`, 'success');
      await loadFiles();
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Upload failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setCreatingFolder(true);
    setError(null);
    try {
      const name = newFolderName.trim();
      await apiRequest('/api/files/folder', token, {
        method: 'POST',
        body: JSON.stringify({ path: currentPath, name }),
      });
      setNewFolderName('');
      setShowNewFolder(false);
      notify(`Folder "${name}" created.`, 'success');
      await loadFiles();
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Failed to create folder.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleRename = async (relPath: string) => {
    if (!renameValue.trim()) return;
    setBusyPath(relPath);
    setError(null);
    try {
      await apiRequest('/api/files/rename', token, {
        method: 'POST',
        body: JSON.stringify({ path: relPath, newName: renameValue.trim() }),
      });
      setRenamingPath(null);
      setRenameValue('');
      notify('Item renamed.', 'success');
      await loadFiles();
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Rename failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusyPath(null);
    }
  };

  const handleDelete = async (relPath: string) => {
    setBusyPath(relPath);
    setError(null);
    try {
      await apiRequest(`/api/files?path=${encodeURIComponent(relPath)}`, token, {
        method: 'DELETE',
      });
      setConfirmDeletePath(null);
      notify(`Deleted "${relPath}".`, 'success');
      await loadFiles();
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Delete failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusyPath(null);
    }
  };

  const handleDownload = async (entry: FileEntry) => {
    setBusyPath(entry.path);
    setError(null);
    try {
      await apiDownload(
        `/api/files/download?path=${encodeURIComponent(entry.path)}`,
        token,
        entry.name
      );
      notify(`Downloading "${entry.name}"`, 'success');
    } catch (err: unknown) {
      const msg = (err as Error).message || 'Download failed.';
      setError(msg);
      notify(msg, 'error');
    } finally {
      setBusyPath(null);
    }
  };

  const pathSegments = currentPath ? currentPath.split('/').filter(Boolean) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#111827] border border-slate-800/80 rounded-xl p-4">
        <div className="min-w-0">
          <div className="text-xs text-slate-400">
            Confined Shared Root · Max Upload {maxUploadMb} MB
          </div>
          <div className="text-sm font-mono text-slate-200 truncate mt-0.5">
            {sharedDir || 'data/NetShare'}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={loadFiles}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {loading ? 'Loading...' : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={() => setShowNewFolder((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" /> New Folder
          </button>
          {allowUploads && (
            <label
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap ${
                uploading ? 'opacity-70 pointer-events-none' : ''
              }`}
            >
              {uploading ? <Spinner className="w-4 h-4" /> : <Upload className="w-4 h-4" />}
              <span>{uploading ? 'Uploading...' : 'Upload File'}</span>
              <input type="file" onChange={handleUpload} disabled={uploading} className="sr-only" />
            </label>
          )}
        </div>
      </div>

      {showNewFolder && (
        <form
          onSubmit={handleCreateFolder}
          className="flex flex-wrap items-center gap-2 bg-[#111827] border border-slate-800/80 rounded-xl p-3"
        >
          <input
            type="text"
            value={newFolderName}
            disabled={creatingFolder}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="New folder name..."
            className="flex-1 min-w-[180px] px-3 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={creatingFolder}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            {creatingFolder && <Spinner className="w-3.5 h-3.5" />}
            {creatingFolder ? 'Creating...' : 'Create'}
          </button>
          <button
            type="button"
            disabled={creatingFolder}
            onClick={() => setShowNewFolder(false)}
            className="px-3 py-2 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            Cancel
          </button>
        </form>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 text-xs text-slate-400 flex-wrap">
          <button
            type="button"
            onClick={() => setCurrentPath('')}
            className="hover:text-indigo-400 font-medium cursor-pointer"
          >
            NetShare
          </button>
          {pathSegments.map((seg, idx) => {
            const target = pathSegments.slice(0, idx + 1).join('/');
            return (
              <React.Fragment key={target}>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600" />
                <button
                  type="button"
                  onClick={() => setCurrentPath(target)}
                  className="hover:text-indigo-400 font-medium cursor-pointer"
                >
                  {seg}
                </button>
              </React.Fragment>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search files..."
            className="w-full pl-9 pr-3 py-2 text-xs bg-[#111827] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500"
          />
        </div>
      </div>

      {error && (
        <ErrorBanner message={error} onRetry={loadFiles} onDismiss={() => setError(null)} />
      )}

      <div className="bg-[#111827] border border-slate-800/80 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/80 text-xs text-slate-400">
                <th className="py-3 px-4 font-medium">Name</th>
                <th className="py-3 px-4 font-medium text-right">Size</th>
                <th className="py-3 px-4 font-medium">Modified</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-sm">
              {loading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="py-3 px-4">
                      <div className="h-4 w-44 rounded bg-slate-800" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="h-3.5 w-14 rounded bg-slate-800 ml-auto" />
                    </td>
                    <td className="py-3 px-4">
                      <div className="h-3.5 w-28 rounded bg-slate-800" />
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="h-3.5 w-20 rounded bg-slate-800 ml-auto" />
                    </td>
                  </tr>
                ))
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 px-4 text-center text-xs text-slate-400 space-y-2">
                    <div>
                      No files or folders found inside{' '}
                      <span className="font-mono text-slate-300">{sharedDir || 'data/NetShare'}</span>.
                    </div>
                    <div className="text-slate-500">
                      Upload a file above or create a folder here. On Termux, configure Shared Directory in Settings.
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const rowBusy = busyPath === item.path;
                  return (
                    <tr key={item.path} className="hover:bg-slate-800/30 transition-colors">
                      <td className="py-2.5 px-4">
                        {renamingPath === item.path ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              disabled={rowBusy}
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              className="px-2.5 py-1 text-xs bg-[#090D16] border border-indigo-500 rounded text-slate-100"
                            />
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => handleRename(item.path)}
                              className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:underline cursor-pointer disabled:opacity-50"
                            >
                              {rowBusy && <Spinner className="w-3 h-3" />}
                              {rowBusy ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => setRenamingPath(null)}
                              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={rowBusy}
                            onClick={() => (item.isDir ? setCurrentPath(item.path) : handleDownload(item))}
                            className="inline-flex items-center gap-2.5 text-slate-200 hover:text-indigo-400 font-medium text-left cursor-pointer disabled:opacity-60"
                          >
                            {rowBusy ? (
                              <Spinner className="w-4 h-4 text-indigo-400 shrink-0" />
                            ) : item.isDir ? (
                              <Folder className="w-4 h-4 text-indigo-400 shrink-0" />
                            ) : (
                              <FileIcon className="w-4 h-4 text-slate-400 shrink-0" />
                            )}
                            <span className="truncate max-w-xs sm:max-w-md">{item.name}</span>
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-xs text-slate-300 tabular-nums">
                        {item.isDir ? 'Folder' : formatBytes(item.size)}
                      </td>
                      <td className="py-2.5 px-4 font-mono text-xs text-slate-400 tabular-nums">
                        {item.modified.slice(0, 19).replace('T', ' ')}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        {confirmDeletePath === item.path ? (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => handleDelete(item.path)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-rose-600 hover:bg-rose-500 text-white rounded cursor-pointer disabled:opacity-60 whitespace-nowrap"
                            >
                              {rowBusy && <Spinner className="w-3 h-3" />}
                              {rowBusy ? 'Deleting...' : 'Confirm'}
                            </button>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => setConfirmDeletePath(null)}
                              className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            {!item.isDir && (
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => handleDownload(item)}
                                title="Download"
                                className="p-1.5 text-slate-400 hover:text-indigo-400 rounded cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => {
                                setConfirmDeletePath(null);
                                setRenamingPath(item.path);
                                setRenameValue(item.name);
                              }}
                              title="Rename"
                              className="p-1.5 text-slate-400 hover:text-slate-200 rounded cursor-pointer disabled:opacity-50"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              disabled={rowBusy}
                              onClick={() => setConfirmDeletePath(item.path)}
                              title="Delete"
                              className="p-1.5 text-slate-400 hover:text-rose-400 rounded cursor-pointer disabled:opacity-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
