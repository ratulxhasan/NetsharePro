import React, { useCallback, useEffect, useState } from 'react';
import {
  Download,
  Edit3,
  Folder,
  FolderPlus,
  File as FileIcon,
  Search,
  Trash2,
  Upload,
  ChevronRight,
} from 'lucide-react';
import { apiRequest, formatBytes } from '../api';
import { FileEntry } from '../types';

interface FileManagerViewProps {
  token: string;
  allowUploads: boolean;
  maxUploadMb: number;
}

export function FileManagerView({ token, allowUploads, maxUploadMb }: FileManagerViewProps) {
  const [currentPath, setCurrentPath] = useState('');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<FileEntry[]>([]);
  const [sharedDir, setSharedDir] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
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
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [currentPath, search, token]);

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
      await apiRequest('/api/files/upload', token, { method: 'POST', body: fd });
      await loadFiles();
    } catch (err: unknown) {
      setError((err as Error).message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    setError(null);
    try {
      await apiRequest('/api/files/folder', token, {
        method: 'POST',
        body: JSON.stringify({ path: currentPath, name: newFolderName.trim() }),
      });
      setNewFolderName('');
      setShowNewFolder(false);
      await loadFiles();
    } catch (err: unknown) {
      setError((err as Error).message);
    }
  };

  const handleRename = async (relPath: string) => {
    if (!renameValue.trim()) return;
    try {
      await apiRequest('/api/files/rename', token, {
        method: 'POST',
        body: JSON.stringify({ path: relPath, newName: renameValue.trim() }),
      });
      setRenamingPath(null);
      setRenameValue('');
      await loadFiles();
    } catch (err: unknown) {
      setError((err as Error).message);
    }
  };

  const handleDelete = async (relPath: string) => {
    try {
      await apiRequest(`/api/files?path=${encodeURIComponent(relPath)}`, token, {
        method: 'DELETE',
      });
      await loadFiles();
    } catch (err: unknown) {
      setError((err as Error).message);
    }
  };

  const handleDownload = async (entry: FileEntry) => {
    try {
      const res = await fetch(`/api/files/download?path=${encodeURIComponent(entry.path)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Download failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      setError((err as Error).message);
    }
  };

  const pathSegments = currentPath ? currentPath.split('/').filter(Boolean) : [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-[#111827] border border-slate-800/80 rounded-xl p-4">
        <div className="min-w-0">
          <div className="text-xs text-slate-400">Confined Shared Root · Max Upload {maxUploadMb} MB</div>
          <div className="text-sm font-mono text-slate-200 truncate mt-0.5">{sharedDir || 'data/NetShare'}</div>
        </div>
        <div className="flex items-center gap-2 shrink-0 flex-wrap">
          <button
            onClick={() => setShowNewFolder((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
          >
            <FolderPlus className="w-4 h-4" /> New Folder
          </button>
          {allowUploads && (
            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg transition-colors cursor-pointer whitespace-nowrap">
              <Upload className="w-4 h-4" />
              <span>{uploading ? 'Uploading...' : 'Upload File'}</span>
              <input type="file" onChange={handleUpload} disabled={uploading} className="sr-only" />
            </label>
          )}
        </div>
      </div>

      {showNewFolder && (
        <form onSubmit={handleCreateFolder} className="flex items-center gap-2 bg-[#111827] border border-slate-800/80 rounded-xl p-3">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder="Folder name..."
            className="flex-1 px-3 py-2 text-sm bg-[#090D16] border border-slate-700 rounded-lg text-slate-100 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg cursor-pointer whitespace-nowrap"
          >
            Create
          </button>
          <button
            type="button"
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
        <div role="alert" className="text-xs text-rose-400 bg-rose-950/40 border border-rose-800/50 rounded-lg px-3.5 py-2.5">
          {error}
        </div>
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
                <tr>
                  <td colSpan={4} className="py-8 text-center text-xs text-slate-400">
                    Loading directory contents...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 px-4 text-center text-xs text-slate-400 space-y-2">
                    <div>
                      No files or folders found inside <span className="font-mono text-slate-300">{sharedDir || 'data/NetShare'}</span>.
                    </div>
                    <div className="text-slate-500">
                      Upload a file above or create a folder here. On your Android phone via Termux, switch Shared Directory in Settings to <span className="font-mono">~/storage/shared</span> (or <span className="font-mono">DCIM</span>) and ensure Termux has All Files Access.
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((item) => (
                  <tr key={item.path} className="hover:bg-slate-800/30 transition-colors">
                    <td className="py-2.5 px-4">
                      {renamingPath === item.path ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className="px-2.5 py-1 text-xs bg-[#090D16] border border-indigo-500 rounded text-slate-100"
                          />
                          <button
                            onClick={() => handleRename(item.path)}
                            className="text-xs text-indigo-400 hover:underline cursor-pointer"
                          >
                            Save
                          </button>
                          <button
                            onClick={() => setRenamingPath(null)}
                            className="text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          onClick={() => (item.isDir ? setCurrentPath(item.path) : handleDownload(item))}
                          className="inline-flex items-center gap-2.5 text-slate-200 hover:text-indigo-400 font-medium text-left cursor-pointer"
                        >
                          {item.isDir ? (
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
                      <div className="inline-flex items-center gap-2">
                        {!item.isDir && (
                          <button
                            onClick={() => handleDownload(item)}
                            title="Download"
                            className="p-1.5 text-slate-400 hover:text-indigo-400 rounded cursor-pointer"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          onClick={() => {
                            setRenamingPath(item.path);
                            setRenameValue(item.name);
                          }}
                          title="Rename"
                          className="p-1.5 text-slate-400 hover:text-slate-200 rounded cursor-pointer"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleDelete(item.path)}
                          title="Delete"
                          className="p-1.5 text-slate-400 hover:text-rose-400 rounded cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
