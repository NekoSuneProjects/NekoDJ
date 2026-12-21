// File System Access API pieces not yet in TypeScript's DOM lib (Chrome/Edge only).
interface FilePickerAcceptType {
  description?: string;
  accept: Record<string, string[]>;
}
interface Window {
  showOpenFilePicker?(options?: { multiple?: boolean; types?: FilePickerAcceptType[]; id?: string }): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker?(options?: { id?: string; mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
}
interface FileSystemHandle {
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>;
}
interface DataTransferItem {
  getAsFileSystemHandle?(): Promise<FileSystemHandle | null>;
}
