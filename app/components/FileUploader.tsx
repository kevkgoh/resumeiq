import {useState, useCallback} from 'react'
import {useDropzone, type FileRejection} from 'react-dropzone'
import { formatSize } from '../lib/utils'

interface FileUploaderProps {
    // onFileSelect?: (file: File | null) => void;
    file: File | null;
    onFileSelect?: (file: File | null) => void;
}

const maxFileSize = 20 * 1024 * 1024;

const FileUploader = ({ file, onFileSelect }: FileUploaderProps) => {
    const [error, setError] = useState('');
    const onDrop = useCallback((acceptedFiles: File[]) => {
        const selectedFile = acceptedFiles[0] || null;
        setError('');
        onFileSelect?.(selectedFile);
    }, [onFileSelect]);

    const onDropRejected = useCallback((rejections: FileRejection[]) => {
        const firstError = rejections[0]?.errors[0];
        if (firstError?.code === 'file-too-large') {
            setError(`This PDF is larger than ${formatSize(maxFileSize)}. Choose a smaller file.`);
        } else if (firstError?.code === 'file-invalid-type') {
            setError('This file is not a PDF. Choose a PDF document to continue.');
        } else {
            setError(firstError?.message || 'This file could not be uploaded. Choose one PDF and try again.');
        }
    }, []);

    const {getRootProps, getInputProps, isDragActive} = useDropzone({
        onDrop,
        onDropRejected,
        multiple: false,
        accept: { 'application/pdf': ['.pdf']},
        maxSize: maxFileSize,
    })

    return (
        <div className="w-full gradient-border">
            <div {...getRootProps()}>
                <input {...getInputProps({ required: true, 'aria-label': 'Upload resume PDF' })} />

                <div className={`space-y-4 cursor-pointer rounded-xl p-2 ${isDragActive ? 'bg-indigo-50' : ''}`}>
                    {file ? (
                        <div className="uploader-selected-file" onClick={(e) => e.stopPropagation()}>
                            <img src="/images/pdf.png" alt="pdf" className="size-10" />
                            <div className="flex items-center space-x-3">
                                <div>
                                    <p className="text-sm font-medium text-gray-700 truncate max-w-xs">
                                        {file.name}
                                    </p>
                                    <p className="text-sm text-gray-500">
                                        {formatSize(file.size)}
                                    </p>
                                </div>
                            </div>
                                <button type="button" className="p-2 cursor-pointer" aria-label="Remove selected PDF" onClick={(e) => {
                                e.stopPropagation();
                                setError('');
                                onFileSelect?.(null);
                            }}>
                                <img src="/icons/cross.svg" alt="remove" className="w-4 h-4" />
                            </button>
                        </div>
                    ): (
                        <div>
                            <div className="mx-auto w-16 h-16 flex items-center justify-center mb-2">
                                <img src="/icons/info.svg" alt="upload" className="size-20" />
                            </div>
                            <p className="text-lg text-gray-500">
                                <span className="font-semibold">
                                    Click to upload
                                </span> or drag and drop
                            </p>
                            <p className="text-lg text-gray-500">PDF (max {formatSize(maxFileSize)})</p>
                        </div>
                    )}
                </div>
            </div>
            {error && <p role="alert" className="mt-3 text-sm font-medium text-red-700">{error}</p>}
        </div>
    )
}
export default FileUploader
