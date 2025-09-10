import { useState } from 'react';

export default function Home() {
  const [file, setFile] = useState(null);
  const [uploadStatus, setUploadStatus] = useState('');
  const [isUploading, setIsUploading] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [isQuerying, setIsQuerying] = useState(false);

  const handleFileChange = (e) => {
    setFile(e.target.files[0]);
  };

  const handleUpload = async (e) => {
    e.preventDefault();
    if (!file) {
      alert('Please select a PDF file');
      return;
    }

    setIsUploading(true);
    setUploadStatus('');

    const formData = new FormData();
    formData.append('pdf', file);

    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData,
      });

      const data = await response.json();

      if (response.ok) {
        setUploadStatus(`Success: ${data.message}`);
      } else {
        setUploadStatus(`Error: ${data.error}`);
      }
    } catch (error) {
      setUploadStatus('Error: Failed to upload PDF');
      console.error('Upload error:', error);
    } finally {
      setIsUploading(false);
    }
  };

  const handleQuery = async (e) => {
    e.preventDefault();
    if (!question) {
      alert('Please enter a question');
      return;
    }

    setIsQuerying(true);
    setAnswer('');

    try {
      const response = await fetch('/api/query', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ question }),
      });

      const data = await response.json();

      if (response.ok) {
        setAnswer(data.answer);
      } else {
        setAnswer(`Error: ${data.error}`);
      }
    } catch (error) {
      setAnswer('Error: Failed to get answer');
      console.error('Query error:', error);
    } finally {
      setIsQuerying(false);
    }
  };

  return (
    <div className="container">
      <div className="header">
        <h1>PDF Chat Application</h1>
        <p>Upload a PDF and ask questions about its content</p>
      </div>

      <div className="upload-section">
        <h2>Upload PDF</h2>
        <form onSubmit={handleUpload}>
          <div className="form-group">
            <label htmlFor="pdf-file">Select PDF file:</label>
            <input
              type="file"
              id="pdf-file"
              accept=".pdf"
              onChange={handleFileChange}
            />
          </div>
          <button type="submit" disabled={isUploading}>
            {isUploading ? (
              <>
                <span className="loading"></span> Processing...
              </>
            ) : (
              'Upload and Process PDF'
            )}
          </button>
        </form>
        {uploadStatus && (
          <div className={uploadStatus.includes('Error') ? 'error' : 'response'}>
            {uploadStatus}
          </div>
        )}
      </div>

      <div className="query-section">
        <h2>Ask a Question</h2>
        <form onSubmit={handleQuery}>
          <div className="form-group">
            <label htmlFor="question">Enter your question:</label>
            <input
              type="text"
              id="question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="What would you like to know about the PDF content?"
            />
          </div>
          <button type="submit" disabled={isQuerying}>
            {isQuerying ? (
              <>
                <span className="loading"></span> Thinking...
              </>
            ) : (
              'Ask Question'
            )}
          </button>
        </form>
        {answer && (
          <div className="response">
            <h3>Answer:</h3>
            <p>{answer}</p>
          </div>
        )}
      </div>
    </div>
  );
}