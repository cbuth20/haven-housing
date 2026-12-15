'use client'

import { useEffect, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { getAuthHeaders } from '@/lib/auth-headers'
import { LoadingSpinner } from '@/components/common/LoadingSpinner'
import { Button } from '@/components/common/Button'
import { CheckCircleIcon, XCircleIcon, ClockIcon } from '@heroicons/react/24/outline'

interface Submission {
  id: string
  submission_data: any
  submitter_name: string
  submitter_email: string
  status: 'pending' | 'approved' | 'rejected'
  created_at: string
}

export default function SubmissionsPage() {
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [filter, setFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('pending')
  const [selected, setSelected] = useState<Submission | null>(null)
  const [notes, setNotes] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)

  const loadSubmissions = async () => {
    setIsLoading(true)
    try {
      let query = supabase.from('property_submissions').select('*').order('created_at', { ascending: false })
      if (filter !== 'all') query = query.eq('status', filter)
      const { data } = await query
      setSubmissions(data || [])
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- async data load when the filter changes; state updates come from the fetch
    loadSubmissions()
  }, [filter])

  const handleApprove = async (sub: Submission) => {
    if (!confirm('Approve?')) return
    setIsProcessing(true)
    try {
      const response = await fetch('/.netlify/functions/property-submission-approve', {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ submissionId: sub.id, notes }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        alert(data.message || data.error || 'Something went wrong. Please try again.')
        return
      }
      alert('Approved!')
      setSelected(null)
      setNotes('')
      loadSubmissions()
    } finally {
      setIsProcessing(false)
    }
  }

  const handleReject = async (sub: Submission) => {
    if (!confirm('Reject this submission?')) return
    setIsProcessing(true)
    try {
      const response = await fetch('/.netlify/functions/property-submission-reject', {
        method: 'POST',
        headers: await getAuthHeaders(),
        body: JSON.stringify({ submissionId: sub.id, notes }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        alert(data.message || data.error || 'Something went wrong. Please try again.')
        return
      }
      alert('Rejected')
      setSelected(null)
      setNotes('')
      loadSubmissions()
    } finally {
      setIsProcessing(false)
    }
  }

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <div>
        <h1 className="text-xl font-heading font-bold text-navy">Property Submissions</h1>
        <p className="text-gray-600 mt-2">Review property submissions</p>
      </div>

      <div className="flex gap-2">
        {['pending', 'approved', 'rejected', 'all'].map((f) => (
          <Button key={f} variant={filter === f ? 'primary' : 'ghost'} size="sm" onClick={() => setFilter(f as any)}>
            {f}
          </Button>
        ))}
      </div>

      {isLoading ? (
        <LoadingSpinner size="lg" />
      ) : submissions.length === 0 ? (
        <div className="bg-white rounded-lg shadow-md p-8 text-center">
          <p className="text-gray-500">No submissions</p>
        </div>
      ) : (
        <div className="space-y-4">
          {submissions.map((sub) => (
            <div key={sub.id} className="bg-white rounded-lg shadow-md p-4">
              <div className="flex justify-between mb-4">
                <div>
                  <h3 className="text-base font-bold text-navy">{sub.submission_data.title}</h3>
                  <p className="text-gray-600">{sub.submission_data.city}, {sub.submission_data.state}</p>
                </div>
                <span className={`px-2 py-1 rounded text-xs font-semibold ${
                  sub.status === 'pending' ? 'bg-yellow-100 text-yellow-800' :
                  sub.status === 'approved' ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                }`}>{sub.status}</span>
              </div>

              <div className="grid grid-cols-4 gap-4 mb-4 text-sm">
                <div><strong>Rent:</strong> ${sub.submission_data.monthlyRent}/mo</div>
                <div><strong>Beds/Baths:</strong> {sub.submission_data.beds}/{sub.submission_data.baths}</div>
                <div><strong>By:</strong> {sub.submitter_name}</div>
                <div><strong>Date:</strong> {new Date(sub.created_at).toLocaleDateString()}</div>
              </div>

              {selected?.id === sub.id ? (
                <div className="border-t pt-4 space-y-4">
                  <div className="bg-gray-50 p-4 rounded text-sm space-y-3">
                    <p><strong>Address:</strong> {sub.submission_data.streetAddress}</p>
                    <p><strong>Description:</strong> {sub.submission_data.description}</p>
                    <p><strong>Landlord:</strong> {sub.submission_data.landlordName} - {sub.submission_data.landlordEmail}</p>
                    {sub.submission_data.mediaGalleryUrls && sub.submission_data.mediaGalleryUrls.length > 0 && (
                      <div>
                        <strong>Photos ({sub.submission_data.mediaGalleryUrls.length}):</strong>
                        <div className="grid grid-cols-3 md:grid-cols-4 gap-2 mt-2">
                          {sub.submission_data.mediaGalleryUrls.map((url: string, i: number) => (
                            <img
                              key={i}
                              src={url}
                              alt={`Submission photo ${i + 1}`}
                              className="w-full h-24 object-cover rounded"
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {sub.status === 'pending' && (
                    <>
                      <textarea
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="Review notes..."
                        className="w-full px-3 py-2 border rounded-lg"
                        rows={2}
                      />
                      <div className="flex items-center gap-2">
                        <Button variant="primary" size="sm" className="flex items-center justify-center" onClick={() => handleApprove(sub)} disabled={isProcessing}>
                          <CheckCircleIcon className="h-4 w-4 mr-1.5 flex-shrink-0" /> Approve
                        </Button>
                        <Button variant="danger" size="sm" className="flex items-center justify-center" onClick={() => handleReject(sub)} disabled={isProcessing}>
                          <XCircleIcon className="h-4 w-4 mr-1.5 flex-shrink-0" /> Reject
                        </Button>
                        <Button variant="outline" size="sm" className="flex items-center justify-center" onClick={() => setSelected(null)}>Cancel</Button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <Button variant="outline" size="sm" onClick={() => setSelected(sub)}>View Details</Button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
