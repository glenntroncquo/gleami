export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.17"
  }
  public: {
    Tables: {
      appointment: {
        Row: {
          allow_overlap: boolean | null
          booked_contact: Json | null
          cancel_reason: string | null
          canceled_by: string | null
          client_email: string | null
          client_id: string
          company_id: string
          created_at: string
          deposit_amount: number | null
          deposit_paid_at: string | null
          end: string
          external_reference_id: string | null
          free_duration: number | null
          free_duration_offset: number | null
          hold_expires_at: string | null
          id: string
          image_path: string | null
          is_canceled: boolean
          location_id: string
          notes: string | null
          price: number
          reminder_sent: boolean | null
          send_confirmation: boolean | null
          staff_id: string
          staff_image_path: string | null
          staff_notes: string | null
          start: string
          status: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          allow_overlap?: boolean | null
          booked_contact?: Json | null
          cancel_reason?: string | null
          canceled_by?: string | null
          client_email?: string | null
          client_id: string
          company_id: string
          created_at?: string
          deposit_amount?: number | null
          deposit_paid_at?: string | null
          end: string
          external_reference_id?: string | null
          free_duration?: number | null
          free_duration_offset?: number | null
          hold_expires_at?: string | null
          id?: string
          image_path?: string | null
          is_canceled?: boolean
          location_id: string
          notes?: string | null
          price: number
          reminder_sent?: boolean | null
          send_confirmation?: boolean | null
          staff_id: string
          staff_image_path?: string | null
          staff_notes?: string | null
          start: string
          status?: string | null
          updated_at?: string | null
        }
        Update: {
          allow_overlap?: boolean | null
          booked_contact?: Json | null
          cancel_reason?: string | null
          canceled_by?: string | null
          client_email?: string | null
          client_id?: string
          company_id?: string
          created_at?: string
          deposit_amount?: number | null
          deposit_paid_at?: string | null
          end?: string
          external_reference_id?: string | null
          free_duration?: number | null
          free_duration_offset?: number | null
          hold_expires_at?: string | null
          id?: string
          image_path?: string | null
          is_canceled?: boolean
          location_id?: string
          notes?: string | null
          price?: number
          reminder_sent?: boolean | null
          send_confirmation?: boolean | null
          staff_id?: string
          staff_image_path?: string | null
          staff_notes?: string | null
          start?: string
          status?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_access_token: {
        Row: {
          appointment_id: string
          created_at: string
          expires_at: string
          id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          appointment_id: string
          created_at?: string
          expires_at: string
          id?: string
          token_hash: string
        }
        Update: {
          appointment_id?: string
          created_at?: string
          expires_at?: string
          id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "appointment_access_token_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointment"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_segment: {
        Row: {
          allow_overlap: boolean
          appointment_id: string
          company_id: string
          created_at: string
          ends_at: string
          id: string
          location_id: string
          price: number | null
          price_net: number | null
          sequence: number
          service_id: string
          service_variant_id: string
          staff_id: string
          starts_at: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          allow_overlap?: boolean
          appointment_id: string
          company_id: string
          created_at?: string
          ends_at: string
          id?: string
          location_id: string
          price?: number | null
          price_net?: number | null
          sequence: number
          service_id: string
          service_variant_id: string
          staff_id: string
          starts_at: string
          updated_at?: string | null
        }
        Update: {
          allow_overlap?: boolean
          appointment_id?: string
          company_id?: string
          created_at?: string
          ends_at?: string
          id?: string
          location_id?: string
          price?: number | null
          price_net?: number | null
          sequence?: number
          service_id?: string
          service_variant_id?: string
          staff_id?: string
          starts_at?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_segment_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_service_variant_id_fkey"
            columns: ["service_variant_id"]
            isOneToOne: false
            referencedRelation: "service_variant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      appointment_segment_phase: {
        Row: {
          allow_overlap: boolean
          appointment_segment_id: string
          company_id: string
          created_at: string
          ends_at: string
          id: string
          location_id: string
          phase_type: string
          sequence: number
          staff_id: string
          starts_at: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          allow_overlap?: boolean
          appointment_segment_id: string
          company_id: string
          created_at?: string
          ends_at: string
          id?: string
          location_id: string
          phase_type: string
          sequence: number
          staff_id: string
          starts_at: string
          updated_at?: string | null
        }
        Update: {
          allow_overlap?: boolean
          appointment_segment_id?: string
          company_id?: string
          created_at?: string
          ends_at?: string
          id?: string
          location_id?: string
          phase_type?: string
          sequence?: number
          staff_id?: string
          starts_at?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "appointment_segment_phase_appointment_segment_id_fkey"
            columns: ["appointment_segment_id"]
            isOneToOne: false
            referencedRelation: "appointment_segment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_phase_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_phase_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "appointment_segment_phase_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_hold: {
        Row: {
          client_email: string | null
          client_first_name: string | null
          client_id: string | null
          client_last_name: string | null
          client_phone: string | null
          company_id: string
          created_at: string
          deposit_amount: number
          ends_at: string
          expires_at: string
          id: string
          location_id: string | null
          notes: string | null
          price: number
          segments: NonNullable<Json>
          service_id: string
          staff_id: string
          starts_at: string
          status: string
          stripe_checkout_session_id: string | null
          stripe_payment_intent_id: string | null
        }
        ComputedFields: never
        Insert: {
          client_email?: string | null
          client_first_name?: string | null
          client_id?: string | null
          client_last_name?: string | null
          client_phone?: string | null
          company_id: string
          created_at?: string
          deposit_amount: number
          ends_at: string
          expires_at: string
          id?: string
          location_id?: string | null
          notes?: string | null
          price: number
          segments?: NonNullable<Json>
          service_id: string
          staff_id: string
          starts_at: string
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
        }
        Update: {
          client_email?: string | null
          client_first_name?: string | null
          client_id?: string | null
          client_last_name?: string | null
          client_phone?: string | null
          company_id?: string
          created_at?: string
          deposit_amount?: number
          ends_at?: string
          expires_at?: string
          id?: string
          location_id?: string | null
          notes?: string | null
          price?: number
          segments?: NonNullable<Json>
          service_id?: string
          staff_id?: string
          starts_at?: string
          status?: string
          stripe_checkout_session_id?: string | null
          stripe_payment_intent_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "booking_hold_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_hold_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_hold_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_hold_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "booking_hold_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      client: {
        Row: {
          company_id: string
          created_at: string
          email: string | null
          first_name: string | null
          id: string
          last_name: string | null
          phone: string | null
          search_vector: unknown
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          email?: string | null
          first_name?: string | null
          id?: string
          last_name?: string | null
          phone?: string | null
          search_vector?: never
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          email?: string | null
          first_name?: string | null
          id?: string
          last_name?: string | null
          phone?: string | null
          search_vector?: never
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      client_location: {
        Row: {
          client_id: string
          created_at: string
          location_id: string
        }
        ComputedFields: never
        Insert: {
          client_id: string
          created_at?: string
          location_id: string
        }
        Update: {
          client_id?: string
          created_at?: string
          location_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "client_location_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "client_location_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
        ]
      }
      client_notes: {
        Row: {
          client_id: string
          company_id: string
          created_at: string
          id: string
          note: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          client_id: string
          company_id: string
          created_at?: string
          id?: string
          note?: string | null
          updated_at?: string | null
        }
        Update: {
          client_id?: string
          company_id?: string
          created_at?: string
          id?: string
          note?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "client_notes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
        ]
      }
      company: {
        Row: {
          city: string | null
          country: string | null
          created_at: string
          deposit_enabled: boolean
          deposit_fixed_amount: number | null
          deposit_percent: number | null
          deposit_type: string | null
          description: string | null
          email: string | null
          geo_location: unknown
          id: string
          image_url: string | null
          name: string
          postal_code: string | null
          setup_status: string
          slug: string | null
          state: string | null
          street: string | null
          updated_at: string | null
          website: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          country?: string | null
          created_at?: string
          deposit_enabled?: boolean
          deposit_fixed_amount?: number | null
          deposit_percent?: number | null
          deposit_type?: string | null
          description?: string | null
          email?: string | null
          geo_location?: unknown
          id?: string
          image_url?: string | null
          name: string
          postal_code?: string | null
          setup_status?: string
          slug?: string | null
          state?: string | null
          street?: string | null
          updated_at?: string | null
          website?: string | null
        }
        Update: {
          city?: string | null
          country?: string | null
          created_at?: string
          deposit_enabled?: boolean
          deposit_fixed_amount?: number | null
          deposit_percent?: number | null
          deposit_type?: string | null
          description?: string | null
          email?: string | null
          geo_location?: unknown
          id?: string
          image_url?: string | null
          name?: string
          postal_code?: string | null
          setup_status?: string
          slug?: string | null
          state?: string | null
          street?: string | null
          updated_at?: string | null
          website?: string | null
        }
        Relationships: []
      }
      company_integrations: {
        Row: {
          active: boolean | null
          api_key: string | null
          api_password: string | null
          company_id: string | null
          config: Json | null
          created_at: string
          external_company_id: string | null
          id: string
          integration_type: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          api_key?: string | null
          api_password?: string | null
          company_id?: string | null
          config?: Json | null
          created_at?: string
          external_company_id?: string | null
          id?: string
          integration_type?: string | null
          updated_at?: string | null
        }
        Update: {
          active?: boolean | null
          api_key?: string | null
          api_password?: string | null
          company_id?: string | null
          config?: Json | null
          created_at?: string
          external_company_id?: string | null
          id?: string
          integration_type?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "company_integrations_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      company_membership: {
        Row: {
          company_id: string
          created_at: string
          id: string
          role_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          role_id: string
          user_id: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          role_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_membership_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_membership_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "role"
            referencedColumns: ["id"]
          },
        ]
      }
      company_payment_account: {
        Row: {
          charges_enabled: boolean
          company_id: string
          created_at: string
          details_submitted: boolean
          payouts_enabled: boolean
          provider: string
          provider_account_id: string
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          charges_enabled?: boolean
          company_id: string
          created_at?: string
          details_submitted?: boolean
          payouts_enabled?: boolean
          provider?: string
          provider_account_id: string
          updated_at?: string
        }
        Update: {
          charges_enabled?: boolean
          company_id?: string
          created_at?: string
          details_submitted?: boolean
          payouts_enabled?: boolean
          provider?: string
          provider_account_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "company_payment_account_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      company_setup: {
        Row: {
          address: NonNullable<Json>
          business_name: string | null
          categories: string[]
          company_id: string | null
          completed_at: string | null
          created_at: string
          current_software: string | null
          current_step: number
          id: string
          idempotency_key: string | null
          location_id: string | null
          opening_hours: NonNullable<Json>
          status: string
          team_size: string | null
          updated_at: string
          user_id: string
          website: string | null
        }
        ComputedFields: never
        Insert: {
          address?: NonNullable<Json>
          business_name?: string | null
          categories?: string[]
          company_id?: string | null
          completed_at?: string | null
          created_at?: string
          current_software?: string | null
          current_step?: number
          id?: string
          idempotency_key?: string | null
          location_id?: string | null
          opening_hours?: NonNullable<Json>
          status?: string
          team_size?: string | null
          updated_at?: string
          user_id: string
          website?: string | null
        }
        Update: {
          address?: NonNullable<Json>
          business_name?: string | null
          categories?: string[]
          company_id?: string | null
          completed_at?: string | null
          created_at?: string
          current_software?: string | null
          current_step?: number
          id?: string
          idempotency_key?: string | null
          location_id?: string | null
          opening_hours?: NonNullable<Json>
          status?: string
          team_size?: string | null
          updated_at?: string
          user_id?: string
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "company_setup_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: true
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "company_setup_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
        ]
      }
      deposit_policy: {
        Row: {
          amount: number
          amount_type: string
          company_id: string
          created_at: string
          id: string
          is_active: boolean
          rule_type: string
          service_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount: number
          amount_type: string
          company_id: string
          created_at?: string
          id?: string
          is_active?: boolean
          rule_type: string
          service_id?: string | null
          updated_at?: string | null
        }
        Update: {
          amount?: number
          amount_type?: string
          company_id?: string
          created_at?: string
          id?: string
          is_active?: boolean
          rule_type?: string
          service_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deposit_policy_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deposit_policy_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
        ]
      }
      invitation: {
        Row: {
          accepted_at: string | null
          company_id: string
          created_at: string
          email: string
          email_sent_at: string | null
          expires_at: string | null
          first_name: string | null
          id: string
          invited_by: string | null
          last_name: string | null
          location_id: string | null
          role_id: string
          staff_id: string | null
          status: string
          token_hash: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          accepted_at?: string | null
          company_id: string
          created_at?: string
          email: string
          email_sent_at?: string | null
          expires_at?: string | null
          first_name?: string | null
          id?: string
          invited_by?: string | null
          last_name?: string | null
          location_id?: string | null
          role_id: string
          staff_id?: string | null
          status: string
          token_hash?: string | null
          updated_at?: string | null
        }
        Update: {
          accepted_at?: string | null
          company_id?: string
          created_at?: string
          email?: string
          email_sent_at?: string | null
          expires_at?: string | null
          first_name?: string | null
          id?: string
          invited_by?: string | null
          last_name?: string | null
          location_id?: string | null
          role_id?: string
          staff_id?: string | null
          status?: string
          token_hash?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invitation_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitation_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "role"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitation_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      location: {
        Row: {
          city: string | null
          company_id: string
          country: string | null
          created_at: string
          email: string | null
          geo_location: unknown
          id: string
          image_url: string | null
          is_active: boolean
          is_listed: boolean
          is_primary: boolean
          marketplace_description: string | null
          marketplace_instagram: string | null
          marketplace_opening_hours: NonNullable<Json>
          marketplace_phone: string | null
          marketplace_published_at: string | null
          marketplace_website: string | null
          name: string
          postal_code: string | null
          slug: string | null
          state: string | null
          street: string | null
          timezone: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          city?: string | null
          company_id: string
          country?: string | null
          created_at?: string
          email?: string | null
          geo_location?: unknown
          id?: string
          image_url?: string | null
          is_active?: boolean
          is_listed?: boolean
          is_primary?: boolean
          marketplace_description?: string | null
          marketplace_instagram?: string | null
          marketplace_opening_hours?: NonNullable<Json>
          marketplace_phone?: string | null
          marketplace_published_at?: string | null
          marketplace_website?: string | null
          name: string
          postal_code?: string | null
          slug?: string | null
          state?: string | null
          street?: string | null
          timezone?: string
          updated_at?: string | null
        }
        Update: {
          city?: string | null
          company_id?: string
          country?: string | null
          created_at?: string
          email?: string | null
          geo_location?: unknown
          id?: string
          image_url?: string | null
          is_active?: boolean
          is_listed?: boolean
          is_primary?: boolean
          marketplace_description?: string | null
          marketplace_instagram?: string | null
          marketplace_opening_hours?: NonNullable<Json>
          marketplace_phone?: string | null
          marketplace_published_at?: string | null
          marketplace_website?: string | null
          name?: string
          postal_code?: string | null
          slug?: string | null
          state?: string | null
          street?: string | null
          timezone?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "location_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      location_marketplace_category: {
        Row: {
          created_at: string
          location_id: string
          marketplace_category_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          location_id: string
          marketplace_category_id: string
        }
        Update: {
          created_at?: string
          location_id?: string
          marketplace_category_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "location_marketplace_category_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_marketplace_category_marketplace_category_id_fkey"
            columns: ["marketplace_category_id"]
            isOneToOne: false
            referencedRelation: "marketplace_category"
            referencedColumns: ["id"]
          },
        ]
      }
      location_membership: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          location_id: string
          role_id: string
          staff_id: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          location_id: string
          role_id: string
          staff_id?: string | null
          user_id?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          location_id?: string
          role_id?: string
          staff_id?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "location_membership_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_membership_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "role"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_membership_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      location_service: {
        Row: {
          created_at: string
          location_id: string
          service_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          location_id: string
          service_id: string
        }
        Update: {
          created_at?: string
          location_id?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "location_service_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "location_service_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_category: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          name: string
          parent_id: string | null
          slug: string
          sort_order: number
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id: string
          is_active?: boolean
          name: string
          parent_id?: string | null
          slug: string
          sort_order: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          name?: string
          parent_id?: string | null
          slug?: string
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_category_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "marketplace_category"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_category_translation: {
        Row: {
          locale: string
          marketplace_category_id: string
          name: string
        }
        ComputedFields: never
        Insert: {
          locale: string
          marketplace_category_id: string
          name: string
        }
        Update: {
          locale?: string
          marketplace_category_id?: string
          name?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_category_translation_marketplace_category_id_fkey"
            columns: ["marketplace_category_id"]
            isOneToOne: false
            referencedRelation: "marketplace_category"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_location_like: {
        Row: {
          created_at: string
          location_id: string
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          location_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          location_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_location_like_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_media: {
        Row: {
          company_id: string
          created_at: string
          id: string
          location_id: string
          sort_order: number
          storage_path: string
          type: string
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          location_id: string
          sort_order?: number
          storage_path: string
          type?: string
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          location_id?: string
          sort_order?: number
          storage_path?: string
          type?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_media_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_media_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
        ]
      }
      marketplace_search_location: {
        Row: {
          address: string | null
          category_ids: string[]
          city: string | null
          company_id: string
          coordinates: unknown
          image_url: string | null
          like_count: number
          location_id: string
          name: string
          rating: number | null
          review_count: number
          search_text: string
          search_vector: unknown
          slug: string
          treatments: NonNullable<Json>
          updated_at: string
        }
        ComputedFields: never
        Insert: {
          address?: string | null
          category_ids?: string[]
          city?: string | null
          company_id: string
          coordinates: unknown
          image_url?: string | null
          like_count?: number
          location_id: string
          name: string
          rating?: number | null
          review_count?: number
          search_text?: string
          search_vector?: never
          slug: string
          treatments?: NonNullable<Json>
          updated_at?: string
        }
        Update: {
          address?: string | null
          category_ids?: string[]
          city?: string | null
          company_id?: string
          coordinates?: unknown
          image_url?: string | null
          like_count?: number
          location_id?: string
          name?: string
          rating?: number | null
          review_count?: number
          search_text?: string
          search_vector?: never
          slug?: string
          treatments?: NonNullable<Json>
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "marketplace_search_location_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "marketplace_search_location_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: true
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
        ]
      }
      order: {
        Row: {
          amount_paid: number | null
          client_id: string | null
          company_id: string | null
          completed_at: string | null
          created_at: string
          date: string | null
          discount_amount: number | null
          id: string
          location_id: string
          notes: string | null
          order_number: string | null
          payment_status: string | null
          status: string | null
          subtotal: number | null
          tax_amount: number | null
          total_amount: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount_paid?: number | null
          client_id?: string | null
          company_id?: string | null
          completed_at?: string | null
          created_at?: string
          date?: string | null
          discount_amount?: number | null
          id?: string
          location_id: string
          notes?: string | null
          order_number?: string | null
          payment_status?: string | null
          status?: string | null
          subtotal?: number | null
          tax_amount?: number | null
          total_amount?: number | null
          updated_at?: string | null
        }
        Update: {
          amount_paid?: number | null
          client_id?: string | null
          company_id?: string | null
          completed_at?: string | null
          created_at?: string
          date?: string | null
          discount_amount?: number | null
          id?: string
          location_id?: string
          notes?: string | null
          order_number?: string | null
          payment_status?: string | null
          status?: string | null
          subtotal?: number | null
          tax_amount?: number | null
          total_amount?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "order_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
        ]
      }
      order_item: {
        Row: {
          appointment_id: string | null
          appointment_segment_id: string | null
          company_id: string
          created_at: string
          discount_amount: number | null
          id: string
          location_id: string
          order_id: string
          product_id: string | null
          quantity: number | null
          service_id: string | null
          service_variant_id: string | null
          total: number | null
          unit_price: number | null
          updated_at: string | null
          vat_rate: number | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          appointment_segment_id?: string | null
          company_id: string
          created_at?: string
          discount_amount?: number | null
          id?: string
          location_id: string
          order_id: string
          product_id?: string | null
          quantity?: number | null
          service_id?: string | null
          service_variant_id?: string | null
          total?: number | null
          unit_price?: number | null
          updated_at?: string | null
          vat_rate?: number | null
        }
        Update: {
          appointment_id?: string | null
          appointment_segment_id?: string | null
          company_id?: string
          created_at?: string
          discount_amount?: number | null
          id?: string
          location_id?: string
          order_id?: string
          product_id?: string | null
          quantity?: number | null
          service_id?: string | null
          service_variant_id?: string | null
          total?: number | null
          unit_price?: number | null
          updated_at?: string | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_item_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_appointment_segment_id_fkey"
            columns: ["appointment_segment_id"]
            isOneToOne: false
            referencedRelation: "appointment_segment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "product"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_item_service_variant_id_fkey"
            columns: ["service_variant_id"]
            isOneToOne: false
            referencedRelation: "service_variant"
            referencedColumns: ["id"]
          },
        ]
      }
      payment: {
        Row: {
          amount: number | null
          amount_gross: number | null
          appointment_id: string | null
          booking_hold_id: string | null
          card_brand: string | null
          card_type: string | null
          cashbook_id: string | null
          company_id: string | null
          created_at: string
          id: string
          last_four_digits: string | null
          location_id: string
          notes: string | null
          order_id: string | null
          paid_at: string | null
          payment_method: string | null
          payment_provider: string | null
          payment_status: string | null
          processor_ref: string | null
          provider_charge_id: string | null
          provider_payment_intent_id: string | null
          provider_refund_id: string | null
          status: string | null
          total_cash_received: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          amount?: number | null
          amount_gross?: number | null
          appointment_id?: string | null
          booking_hold_id?: string | null
          card_brand?: string | null
          card_type?: string | null
          cashbook_id?: string | null
          company_id?: string | null
          created_at?: string
          id?: string
          last_four_digits?: string | null
          location_id: string
          notes?: string | null
          order_id?: string | null
          paid_at?: string | null
          payment_method?: string | null
          payment_provider?: string | null
          payment_status?: string | null
          processor_ref?: string | null
          provider_charge_id?: string | null
          provider_payment_intent_id?: string | null
          provider_refund_id?: string | null
          status?: string | null
          total_cash_received?: number | null
          updated_at?: string | null
        }
        Update: {
          amount?: number | null
          amount_gross?: number | null
          appointment_id?: string | null
          booking_hold_id?: string | null
          card_brand?: string | null
          card_type?: string | null
          cashbook_id?: string | null
          company_id?: string | null
          created_at?: string
          id?: string
          last_four_digits?: string | null
          location_id?: string
          notes?: string | null
          order_id?: string | null
          paid_at?: string | null
          payment_method?: string | null
          payment_provider?: string | null
          payment_status?: string | null
          processor_ref?: string | null
          provider_charge_id?: string | null
          provider_payment_intent_id?: string | null
          provider_refund_id?: string | null
          status?: string | null
          total_cash_received?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_booking_hold_id_fkey"
            columns: ["booking_hold_id"]
            isOneToOne: false
            referencedRelation: "booking_hold"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "order"
            referencedColumns: ["id"]
          },
        ]
      }
      permission: {
        Row: {
          key: string
        }
        ComputedFields: never
        Insert: {
          key: string
        }
        Update: {
          key?: string
        }
        Relationships: []
      }
      product: {
        Row: {
          active: boolean | null
          barcode: string | null
          company_id: string
          cost_price: number | null
          created_at: string
          description: string | null
          id: string
          name: string | null
          price_gross: number | null
          price_net: number | null
          product_category_id: string | null
          product_line_id: string | null
          sku: string | null
          stock_qty: number | null
          updated_at: string | null
          vat_rate: number | null
        }
        ComputedFields: never
        Insert: {
          active?: boolean | null
          barcode?: string | null
          company_id: string
          cost_price?: number | null
          created_at: string
          description?: string | null
          id?: string
          name?: string | null
          price_gross?: number | null
          price_net?: number | null
          product_category_id?: string | null
          product_line_id?: string | null
          sku?: string | null
          stock_qty?: number | null
          updated_at?: string | null
          vat_rate?: number | null
        }
        Update: {
          active?: boolean | null
          barcode?: string | null
          company_id?: string
          cost_price?: number | null
          created_at?: string
          description?: string | null
          id?: string
          name?: string | null
          price_gross?: number | null
          price_net?: number | null
          product_category_id?: string | null
          product_line_id?: string | null
          sku?: string | null
          stock_qty?: number | null
          updated_at?: string | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "product_product_category_id_fkey"
            columns: ["product_category_id"]
            isOneToOne: false
            referencedRelation: "product_category"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_product_line_id_fkey"
            columns: ["product_line_id"]
            isOneToOne: false
            referencedRelation: "product_line"
            referencedColumns: ["id"]
          },
        ]
      }
      product_category: {
        Row: {
          company_id: string | null
          created_at: string
          id: string
          is_active: boolean | null
          name: string | null
          sort_order: number | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          name?: string | null
          sort_order?: number | null
          updated_at?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          name?: string | null
          sort_order?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      product_line: {
        Row: {
          company_id: string | null
          created_at: string
          id: string
          is_active: boolean | null
          name: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          name?: string | null
          updated_at?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_active?: boolean | null
          name?: string | null
          updated_at?: string | null
        }
        Relationships: []
      }
      rate_limit_counter: {
        Row: {
          count: number
          key: string
          window_start: string
        }
        ComputedFields: never
        Insert: {
          count?: number
          key: string
          window_start?: string
        }
        Update: {
          count?: number
          key?: string
          window_start?: string
        }
        Relationships: []
      }
      referral_code: {
        Row: {
          code: string
          company_id: string
          created_at: string
          expires_at: string | null
          id: string
          is_active: boolean | null
          referrer_client_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          code: string
          company_id: string
          created_at?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          referrer_client_id?: string | null
          updated_at?: string | null
        }
        Update: {
          code?: string
          company_id?: string
          created_at?: string
          expires_at?: string | null
          id?: string
          is_active?: boolean | null
          referrer_client_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_code_referrer_client_id_fkey"
            columns: ["referrer_client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
        ]
      }
      referral_redemption: {
        Row: {
          appointment_id: string | null
          company_id: string
          created_at: string
          id: string
          referral_code_id: string
          referred_client_id: string
          referrer_client_id: string | null
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          appointment_id?: string | null
          company_id: string
          created_at?: string
          id?: string
          referral_code_id: string
          referred_client_id: string
          referrer_client_id?: string | null
          updated_at?: string | null
        }
        Update: {
          appointment_id?: string | null
          company_id?: string
          created_at?: string
          id?: string
          referral_code_id?: string
          referred_client_id?: string
          referrer_client_id?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "referral_redemption_appointment_id_fkey"
            columns: ["appointment_id"]
            isOneToOne: false
            referencedRelation: "appointment"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_redemption_referral_code_id_fkey"
            columns: ["referral_code_id"]
            isOneToOne: false
            referencedRelation: "referral_code"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_redemption_referred_client_id_fkey"
            columns: ["referred_client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "referral_redemption_referrer_client_id_fkey"
            columns: ["referrer_client_id"]
            isOneToOne: false
            referencedRelation: "client"
            referencedColumns: ["id"]
          },
        ]
      }
      role: {
        Row: {
          company_id: string | null
          created_at: string
          id: string
          is_system: boolean
          name: string
          scope: string
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_system?: boolean
          name: string
          scope: string
        }
        Update: {
          company_id?: string | null
          created_at?: string
          id?: string
          is_system?: boolean
          name?: string
          scope?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permission: {
        Row: {
          permission_key: string
          role_id: string
        }
        ComputedFields: never
        Insert: {
          permission_key: string
          role_id: string
        }
        Update: {
          permission_key?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permission_permission_key_fkey"
            columns: ["permission_key"]
            isOneToOne: false
            referencedRelation: "permission"
            referencedColumns: ["key"]
          },
          {
            foreignKeyName: "role_permission_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "role"
            referencedColumns: ["id"]
          },
        ]
      }
      service: {
        Row: {
          booking_interval_minutes: number | null
          color: string | null
          company_id: string
          created_at: string
          description: string | null
          display_order: number | null
          id: string
          image_path: string | null
          is_active: boolean | null
          is_deleted: boolean | null
          is_marketplace_visible: boolean
          name: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          booking_interval_minutes?: number | null
          color?: string | null
          company_id: string
          created_at?: string
          description?: string | null
          display_order?: number | null
          id?: string
          image_path?: string | null
          is_active?: boolean | null
          is_deleted?: boolean | null
          is_marketplace_visible?: boolean
          name: string
          updated_at?: string | null
        }
        Update: {
          booking_interval_minutes?: number | null
          color?: string | null
          company_id?: string
          created_at?: string
          description?: string | null
          display_order?: number | null
          id?: string
          image_path?: string | null
          is_active?: boolean | null
          is_deleted?: boolean | null
          is_marketplace_visible?: boolean
          name?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "service_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      service_translation: {
        Row: {
          description: string | null
          locale: string
          name: string
          service_id: string
        }
        ComputedFields: never
        Insert: {
          description?: string | null
          locale: string
          name: string
          service_id: string
        }
        Update: {
          description?: string | null
          locale?: string
          name?: string
          service_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_translation_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
        ]
      }
      service_variant: {
        Row: {
          client_duration_minutes: number
          company_id: string
          created_at: string
          display_order: number | null
          id: string
          image_path: string | null
          is_active: boolean | null
          is_deleted: boolean | null
          max_price: number | null
          name: string
          price: number
          price_net: number | null
          service_id: string
          staff_duration_minutes: number | null
          updated_at: string | null
          vat_rate: number | null
        }
        ComputedFields: never
        Insert: {
          client_duration_minutes: number
          company_id: string
          created_at?: string
          display_order?: number | null
          id?: string
          image_path?: string | null
          is_active?: boolean | null
          is_deleted?: boolean | null
          max_price?: number | null
          name: string
          price: number
          price_net?: number | null
          service_id: string
          staff_duration_minutes?: number | null
          updated_at?: string | null
          vat_rate?: number | null
        }
        Update: {
          client_duration_minutes?: number
          company_id?: string
          created_at?: string
          display_order?: number | null
          id?: string
          image_path?: string | null
          is_active?: boolean | null
          is_deleted?: boolean | null
          max_price?: number | null
          name?: string
          price?: number
          price_net?: number | null
          service_id?: string
          staff_duration_minutes?: number | null
          updated_at?: string | null
          vat_rate?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "service_variant_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_variant_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
        ]
      }
      service_variant_phase: {
        Row: {
          company_id: string
          created_at: string
          duration_minutes: number
          id: string
          label: string | null
          phase_type: string
          sequence: number
          service_variant_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          duration_minutes: number
          id?: string
          label?: string | null
          phase_type: string
          sequence: number
          service_variant_id: string
          updated_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          duration_minutes?: number
          id?: string
          label?: string | null
          phase_type?: string
          sequence?: number
          service_variant_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "service_variant_phase_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "service_variant_phase_service_variant_id_fkey"
            columns: ["service_variant_id"]
            isOneToOne: false
            referencedRelation: "service_variant"
            referencedColumns: ["id"]
          },
        ]
      }
      service_variant_translation: {
        Row: {
          locale: string
          name: string
          service_variant_id: string
        }
        ComputedFields: never
        Insert: {
          locale: string
          name: string
          service_variant_id: string
        }
        Update: {
          locale?: string
          name?: string
          service_variant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "service_variant_translation_service_variant_id_fkey"
            columns: ["service_variant_id"]
            isOneToOne: false
            referencedRelation: "service_variant"
            referencedColumns: ["id"]
          },
        ]
      }
      spatial_ref_sys: {
        Row: {
          auth_name: string | null
          auth_srid: number | null
          proj4text: string | null
          srid: number
          srtext: string | null
        }
        ComputedFields: never
        Insert: {
          auth_name?: string | null
          auth_srid?: number | null
          proj4text?: string | null
          srid: number
          srtext?: string | null
        }
        Update: {
          auth_name?: string | null
          auth_srid?: number | null
          proj4text?: string | null
          srid?: number
          srtext?: string | null
        }
        Relationships: []
      }
      staff: {
        Row: {
          company_id: string | null
          created_at: string
          email: string
          first_name: string | null
          hire_date: string | null
          id: string
          image_path: string | null
          last_name: string | null
          phone: string | null
          slug: string | null
          specialization: string | null
          specialties: string[] | null
          status: string | null
          updated_at: string | null
          user_id: string | null
        }
        ComputedFields: never
        Insert: {
          company_id?: string | null
          created_at?: string
          email: string
          first_name?: string | null
          hire_date?: string | null
          id?: string
          image_path?: string | null
          last_name?: string | null
          phone?: string | null
          slug?: string | null
          specialization?: string | null
          specialties?: string[] | null
          status?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Update: {
          company_id?: string | null
          created_at?: string
          email?: string
          first_name?: string | null
          hire_date?: string | null
          id?: string
          image_path?: string | null
          last_name?: string | null
          phone?: string | null
          slug?: string | null
          specialization?: string | null
          specialties?: string[] | null
          status?: string | null
          updated_at?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_schedule_exception: {
        Row: {
          company_id: string
          created_at: string
          ends_at: string
          id: string
          kind: string
          location_id: string
          staff_id: string
          starts_at: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          ends_at: string
          id?: string
          kind: string
          location_id: string
          staff_id: string
          starts_at: string
          updated_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          ends_at?: string
          id?: string
          kind?: string
          location_id?: string
          staff_id?: string
          starts_at?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_schedule_exception_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_schedule_exception_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_schedule_exception_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_schedule_rule: {
        Row: {
          company_id: string
          created_at: string
          day_of_week: number
          effective_from: string | null
          effective_to: string | null
          end_time: string
          id: string
          is_active: boolean
          location_id: string
          staff_id: string
          start_time: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          day_of_week: number
          effective_from?: string | null
          effective_to?: string | null
          end_time: string
          id?: string
          is_active?: boolean
          location_id: string
          staff_id: string
          start_time: string
          updated_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          day_of_week?: number
          effective_from?: string | null
          effective_to?: string | null
          end_time?: string
          id?: string
          is_active?: boolean
          location_id?: string
          staff_id?: string
          start_time?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_schedule_rule_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_schedule_rule_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_schedule_rule_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_service: {
        Row: {
          company_id: string
          created_at: string
          id: string
          location_id: string
          service_id: string
          staff_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          location_id: string
          service_id: string
          staff_id: string
          updated_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          location_id?: string
          service_id?: string
          staff_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_service_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_service_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_service_service_id_fkey"
            columns: ["service_id"]
            isOneToOne: false
            referencedRelation: "service"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_service_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      staff_service_variant: {
        Row: {
          company_id: string
          created_at: string
          id: string
          location_id: string
          service_variant_id: string
          staff_id: string
          updated_at: string | null
        }
        ComputedFields: never
        Insert: {
          company_id: string
          created_at?: string
          id?: string
          location_id: string
          service_variant_id: string
          staff_id: string
          updated_at?: string | null
        }
        Update: {
          company_id?: string
          created_at?: string
          id?: string
          location_id?: string
          service_variant_id?: string
          staff_id?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "staff_service_variant_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_service_variant_location_id_fkey"
            columns: ["location_id"]
            isOneToOne: false
            referencedRelation: "location"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_service_variant_service_variant_id_fkey"
            columns: ["service_variant_id"]
            isOneToOne: false
            referencedRelation: "service_variant"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "staff_service_variant_staff_id_fkey"
            columns: ["staff_id"]
            isOneToOne: false
            referencedRelation: "staff"
            referencedColumns: ["id"]
          },
        ]
      }
      stripe_event: {
        Row: {
          event_id: string
          livemode: boolean
          processed_at: string
          type: string
        }
        ComputedFields: never
        Insert: {
          event_id: string
          livemode: boolean
          processed_at?: string
          type: string
        }
        Update: {
          event_id?: string
          livemode?: boolean
          processed_at?: string
          type?: string
        }
        Relationships: []
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean | null
          canceled_at: string | null
          company_id: string | null
          created_at: string
          current_period_end: string | null
          current_period_start: string | null
          id: string
          metadata: Json | null
          plan_id: string | null
          start_date: string | null
          status: string | null
          stripe_customer_id: string | null
          stripe_subscription_id: string | null
          updated_at: string | null
          user_id: string
        }
        ComputedFields: never
        Insert: {
          cancel_at_period_end?: boolean | null
          canceled_at?: string | null
          company_id?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          metadata?: Json | null
          plan_id?: string | null
          start_date?: string | null
          status?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string | null
          user_id: string
        }
        Update: {
          cancel_at_period_end?: boolean | null
          canceled_at?: string | null
          company_id?: string | null
          created_at?: string
          current_period_end?: string | null
          current_period_start?: string | null
          id?: string
          metadata?: Json | null
          plan_id?: string | null
          start_date?: string | null
          status?: string | null
          stripe_customer_id?: string | null
          stripe_subscription_id?: string | null
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_company_id_fkey"
            columns: ["company_id"]
            isOneToOne: false
            referencedRelation: "company"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      geography_columns: {
        Row: {
          coord_dimension: number | null
          f_geography_column: unknown
          f_table_catalog: unknown
          f_table_name: unknown
          f_table_schema: unknown
          srid: number | null
          type: string | null
        }
        ComputedFields: never
        Relationships: []
      }
      geometry_columns: {
        Row: {
          coord_dimension: number | null
          f_geometry_column: unknown
          f_table_catalog: string | null
          f_table_name: unknown
          f_table_schema: unknown
          srid: number | null
          type: string | null
        }
        ComputedFields: never
        Insert: {
          coord_dimension?: number | null
          f_geometry_column?: unknown
          f_table_catalog?: string | null
          f_table_name?: unknown
          f_table_schema?: unknown
          srid?: number | null
          type?: string | null
        }
        Update: {
          coord_dimension?: number | null
          f_geometry_column?: unknown
          f_table_catalog?: string | null
          f_table_name?: unknown
          f_table_schema?: unknown
          srid?: number | null
          type?: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      _postgis_deprecate: {
        Args: { newname: string; oldname: string; version: string }
        Returns: undefined
      }
      _postgis_index_extent: {
        Args: { col: string; tbl: unknown }
        Returns: unknown
      }
      _postgis_pgsql_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      _postgis_scripts_pgsql_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      _postgis_selectivity: {
        Args: { att_name: string; geom: unknown; mode?: string; tbl: unknown }
        Returns: number
      }
      _postgis_stats: {
        Args: { ""?: string; att_name: string; tbl: unknown }
        Returns: string
      }
      _st_3dintersects: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_contains: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_containsproperly: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_coveredby:
        | { Args: { geog1: unknown; geog2: unknown }; Returns: boolean }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      _st_covers:
        | { Args: { geog1: unknown; geog2: unknown }; Returns: boolean }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      _st_crosses: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_dwithin: {
        Args: {
          geog1: unknown
          geog2: unknown
          tolerance: number
          use_spheroid?: boolean
        }
        Returns: boolean
      }
      _st_equals: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      _st_intersects: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_linecrossingdirection: {
        Args: { line1: unknown; line2: unknown }
        Returns: number
      }
      _st_longestline: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      _st_maxdistance: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      _st_orderingequals: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_overlaps: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_sortablehash: { Args: { geom: unknown }; Returns: number }
      _st_touches: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      _st_voronoi: {
        Args: {
          clip?: unknown
          g1: unknown
          return_polygons?: boolean
          tolerance?: number
        }
        Returns: unknown
      }
      _st_within: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      account_workspaces: { Args: Record<PropertyKey, never>; Returns: Json }
      addauth: { Args: { "": string }; Returns: boolean }
      addgeometrycolumn:
        | {
            Args: {
              catalog_name: string
              column_name: string
              new_dim: number
              new_srid_in: number
              new_type: string
              schema_name: string
              table_name: string
              use_typmod?: boolean
            }
            Returns: string
          }
        | {
            Args: {
              column_name: string
              new_dim: number
              new_srid: number
              new_type: string
              schema_name: string
              table_name: string
              use_typmod?: boolean
            }
            Returns: string
          }
        | {
            Args: {
              column_name: string
              new_dim: number
              new_srid: number
              new_type: string
              table_name: string
              use_typmod?: boolean
            }
            Returns: string
          }
      adjust_product_stock: {
        Args: { p_delta: number; p_product_id: string }
        Returns: Json
      }
      check_rate_limit: {
        Args: { p_key: string; p_limit: number; p_window_seconds: number }
        Returns: boolean
      }
      create_appointment: {
        Args: {
          p_actual_end: string
          p_actual_start: string
          p_booked_contact?: Json
          p_client_id: string
          p_company_id: string
          p_duration_in_minutes: number
          p_end: string
          p_image_path: string
          p_location_id?: string
          p_notes: string
          p_price: number
          p_segments?: Json
          p_staff_id: string
          p_start: string
        }
        Returns: Json
      }
      create_appointment_staff: {
        Args: {
          p_actual_end: string
          p_actual_start: string
          p_client_id: string
          p_company_id: string
          p_duration_in_minutes: number
          p_email?: string
          p_end: string
          p_first_name?: string
          p_image_path: string
          p_last_name?: string
          p_location_id?: string
          p_notes: string
          p_phone?: string
          p_price: number
          p_segments: Json
          p_staff_id: string
          p_staff_notes?: string
          p_start: string
        }
        Returns: Json
      }
      create_appointment_with_referral: {
        Args: {
          p_actual_end: string
          p_actual_start: string
          p_company_id: string
          p_duration_in_minutes: number
          p_email: string
          p_end: string
          p_first_name: string
          p_image_path: string
          p_last_name: string
          p_location_id?: string
          p_notes: string
          p_phone: string
          p_price: number
          p_referral_code?: string
          p_segments: Json
          p_staff_id: string
          p_start: string
        }
        Returns: Json
      }
      create_location: {
        Args: {
          p_city?: string
          p_company_id: string
          p_country?: string
          p_email?: string
          p_image_url?: string
          p_is_active?: boolean
          p_is_listed?: boolean
          p_lat?: number
          p_lon?: number
          p_name: string
          p_postal_code?: string
          p_slug?: string
          p_state?: string
          p_street?: string
          p_timezone?: string
        }
        Returns: Json
      }
      disablelongtransactions: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      discard_salon_setup: { Args: { p_setup_id: string }; Returns: Json }
      dropgeometrycolumn:
        | {
            Args: {
              catalog_name: string
              column_name: string
              schema_name: string
              table_name: string
            }
            Returns: string
          }
        | {
            Args: {
              column_name: string
              schema_name: string
              table_name: string
            }
            Returns: string
          }
        | { Args: { column_name: string; table_name: string }; Returns: string }
      dropgeometrytable:
        | {
            Args: {
              catalog_name: string
              schema_name: string
              table_name: string
            }
            Returns: string
          }
        | { Args: { schema_name: string; table_name: string }; Returns: string }
        | { Args: { table_name: string }; Returns: string }
      enablelongtransactions: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      equals: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      geometry: { Args: { "": string }; Returns: unknown }
      geometry_above: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_below: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_cmp: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      geometry_contained_3d: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_contains: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_contains_3d: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_distance_box: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      geometry_distance_centroid: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      geometry_eq: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_ge: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_gt: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_le: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_left: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_lt: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_overabove: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_overbelow: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_overlaps: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_overlaps_3d: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_overleft: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_overright: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_right: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_same: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_same_3d: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geometry_within: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      geomfromewkt: { Args: { "": string }; Returns: unknown }
      get_salon_setup: { Args: { p_setup_id?: string }; Returns: Json }
      gettransactionid: { Args: Record<PropertyKey, never>; Returns: unknown }
      has_company_permission: {
        Args: { company_id: string; perm: string }
        Returns: boolean
      }
      has_permission: {
        Args: { location_id: string; perm: string }
        Returns: boolean
      }
      has_permission_for_company: {
        Args: { company_id: string; perm: string }
        Returns: boolean
      }
      longtransactionsenabled: {
        Args: Record<PropertyKey, never>
        Returns: boolean
      }
      marketplace_auth_email_status: {
        Args: { p_email: string }
        Returns: {
          account_exists: boolean
          has_password: boolean
        }[]
      }
      marketplace_link_customer: {
        Args: {
          p_email: string
          p_first_name: string
          p_last_name: string
          p_phone: string
          p_user_id: string
        }
        Returns: {
          appointment_count: number
          client_count: number
        }[]
      }
      marketplace_location: {
        Args: { p_locale?: string; p_slug: string }
        Returns: Json
      }
      marketplace_my_appointments: {
        Args: { p_before?: string; p_limit?: number }
        Returns: {
          ends_at: string
          id: string
          is_canceled: boolean
          location_city: string
          location_id: string
          location_image_url: string
          location_name: string
          location_slug: string
          price: number
          services: string[]
          starts_at: string
          status: string
        }[]
      }
      marketplace_search: {
        Args: {
          p_category_ids?: string[]
          p_cursor_location_id?: string
          p_cursor_score?: number
          p_lat?: number
          p_limit?: number
          p_lng?: number
          p_max_lat?: number
          p_max_lng?: number
          p_min_lat?: number
          p_min_lng?: number
          p_q?: string
          p_radius_km?: number
        }
        Returns: {
          address: string
          category_ids: string[]
          city: string
          company_id: string
          distance_km: number
          image_paths: Json
          image_url: string
          lat: number
          like_count: number
          lng: number
          location_id: string
          name: string
          rating: number
          review_count: number
          score: number
          slug: string
          treatments: Json
        }[]
      }
      my_company_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      my_location_ids: { Args: Record<PropertyKey, never>; Returns: string[] }
      my_locations: {
        Args: Record<PropertyKey, never>
        Returns: {
          city: string | null
          company_id: string
          country: string | null
          created_at: string
          email: string | null
          geo_location: unknown
          id: string
          image_url: string | null
          is_active: boolean
          is_listed: boolean
          is_primary: boolean
          marketplace_description: string | null
          marketplace_instagram: string | null
          marketplace_opening_hours: NonNullable<Json>
          marketplace_phone: string | null
          marketplace_published_at: string | null
          marketplace_website: string | null
          name: string
          postal_code: string | null
          slug: string | null
          state: string | null
          street: string | null
          timezone: string
          updated_at: string | null
        }[]
        SetofOptions: {
          from: "*"
          to: "location"
          isOneToOne: false
          isSetofReturn: true
        }
      }
      my_memberships: {
        Args: Record<PropertyKey, never>
        Returns: {
          company_id: string
          is_active: boolean
          location_id: string
          role_id: string
          role_name: string
          role_scope: string
          source: string
        }[]
      }
      nearby_companies: {
        Args: { radius_m?: number; user_lat: number; user_lon: number }
        Returns: {
          city: string
          distance_m: number
          id: string
          latitude: number
          longitude: number
          name: string
          postal_code: string
          street: string
        }[]
      }
      nearby_companies_v2: {
        Args: {
          radius_m: number
          search_term?: string
          user_lat: number
          user_lon: number
        }
        Returns: {
          city: string
          distance_m: number
          id: string
          latitude: number
          longitude: number
          name: string
          postal_code: string
          street: string
        }[]
      }
      populate_geometry_columns:
        | { Args: { tbl_oid: unknown; use_typmod?: boolean }; Returns: number }
        | { Args: { use_typmod?: boolean }; Returns: string }
      postgis_constraint_dims: {
        Args: { geomcolumn: string; geomschema: string; geomtable: string }
        Returns: number
      }
      postgis_constraint_srid: {
        Args: { geomcolumn: string; geomschema: string; geomtable: string }
        Returns: number
      }
      postgis_constraint_type: {
        Args: { geomcolumn: string; geomschema: string; geomtable: string }
        Returns: string
      }
      postgis_extensions_upgrade: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_full_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_geos_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_lib_build_date: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_lib_revision: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_lib_version: { Args: Record<PropertyKey, never>; Returns: string }
      postgis_libjson_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_liblwgeom_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_libprotobuf_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_libxml_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_proj_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_scripts_build_date: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_scripts_installed: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_scripts_released: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      postgis_svn_version: { Args: Record<PropertyKey, never>; Returns: string }
      postgis_type_name: {
        Args: {
          coord_dimension: number
          geomname: string
          use_new_name?: boolean
        }
        Returns: string
      }
      postgis_version: { Args: Record<PropertyKey, never>; Returns: string }
      postgis_wagyu_version: {
        Args: Record<PropertyKey, never>
        Returns: string
      }
      save_salon_setup: {
        Args: {
          p_idempotency_key?: string
          p_payload?: Json
          p_setup_id?: string
          p_step: number
        }
        Returns: Json
      }
      search_clients: {
        Args: { search_term: string }
        Returns: {
          email: string
          first_name: string
          id: string
          last_name: string
          rank: number
        }[]
      }
      search_clients_by_company: {
        Args: { p_company_id?: string; search_term: string }
        Returns: {
          email: string
          first_name: string
          id: string
          last_name: string
          rank: number
        }[]
      }
      search_companies: {
        Args: {
          radius_m: number
          searchterm?: string
          user_lat: number
          user_lon: number
        }
        Returns: {
          city: string
          distance_m: number
          id: string
          latitude: number
          longitude: number
          name: string
          postal_code: string
          street: string
        }[]
      }
      set_service_variant_phases: {
        Args: { p_phases: Json; p_service_variant_id: string }
        Returns: Json
      }
      st_3dclosestpoint: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_3ddistance: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      st_3dintersects: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      st_3dlongestline: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_3dmakebox: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_3dmaxdistance: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      st_3dshortestline: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_addpoint: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_angle:
        | { Args: { line1: unknown; line2: unknown }; Returns: number }
        | {
            Args: { pt1: unknown; pt2: unknown; pt3: unknown; pt4?: unknown }
            Returns: number
          }
      st_area:
        | { Args: { geog: unknown; use_spheroid?: boolean }; Returns: number }
        | { Args: { "": string }; Returns: number }
      st_asencodedpolyline: {
        Args: { geom: unknown; nprecision?: number }
        Returns: string
      }
      st_asewkt: { Args: { "": string }; Returns: string }
      st_asgeojson:
        | {
            Args: { geog: unknown; maxdecimaldigits?: number; options?: number }
            Returns: string
          }
        | {
            Args: { geom: unknown; maxdecimaldigits?: number; options?: number }
            Returns: string
          }
        | {
            Args: {
              geom_column?: string
              maxdecimaldigits?: number
              pretty_bool?: boolean
              r: Record<string, unknown>
            }
            Returns: string
          }
        | { Args: { "": string }; Returns: string }
      st_asgml:
        | {
            Args: {
              geog: unknown
              id?: string
              maxdecimaldigits?: number
              nprefix?: string
              options?: number
            }
            Returns: string
          }
        | {
            Args: { geom: unknown; maxdecimaldigits?: number; options?: number }
            Returns: string
          }
        | { Args: { "": string }; Returns: string }
        | {
            Args: {
              geog: unknown
              id?: string
              maxdecimaldigits?: number
              nprefix?: string
              options?: number
              version: number
            }
            Returns: string
          }
        | {
            Args: {
              geom: unknown
              id?: string
              maxdecimaldigits?: number
              nprefix?: string
              options?: number
              version: number
            }
            Returns: string
          }
      st_askml:
        | {
            Args: { geog: unknown; maxdecimaldigits?: number; nprefix?: string }
            Returns: string
          }
        | {
            Args: { geom: unknown; maxdecimaldigits?: number; nprefix?: string }
            Returns: string
          }
        | { Args: { "": string }; Returns: string }
      st_aslatlontext: {
        Args: { geom: unknown; tmpl?: string }
        Returns: string
      }
      st_asmarc21: { Args: { format?: string; geom: unknown }; Returns: string }
      st_asmvtgeom: {
        Args: {
          bounds: unknown
          buffer?: number
          clip_geom?: boolean
          extent?: number
          geom: unknown
        }
        Returns: unknown
      }
      st_assvg:
        | {
            Args: { geog: unknown; maxdecimaldigits?: number; rel?: number }
            Returns: string
          }
        | {
            Args: { geom: unknown; maxdecimaldigits?: number; rel?: number }
            Returns: string
          }
        | { Args: { "": string }; Returns: string }
      st_astext: { Args: { "": string }; Returns: string }
      st_astwkb:
        | {
            Args: {
              geom: unknown
              prec?: number
              prec_m?: number
              prec_z?: number
              with_boxes?: boolean
              with_sizes?: boolean
            }
            Returns: string
          }
        | {
            Args: {
              geom: unknown[]
              ids: number[]
              prec?: number
              prec_m?: number
              prec_z?: number
              with_boxes?: boolean
              with_sizes?: boolean
            }
            Returns: string
          }
      st_asx3d: {
        Args: { geom: unknown; maxdecimaldigits?: number; options?: number }
        Returns: string
      }
      st_azimuth:
        | { Args: { geog1: unknown; geog2: unknown }; Returns: number }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: number }
      st_boundingdiagonal: {
        Args: { fits?: boolean; geom: unknown }
        Returns: unknown
      }
      st_buffer:
        | {
            Args: { geom: unknown; options?: string; radius: number }
            Returns: unknown
          }
        | {
            Args: { geom: unknown; quadsegs: number; radius: number }
            Returns: unknown
          }
      st_centroid: { Args: { "": string }; Returns: unknown }
      st_clipbybox2d: {
        Args: { box: unknown; geom: unknown }
        Returns: unknown
      }
      st_closestpoint: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_collect: { Args: { geom1: unknown; geom2: unknown }; Returns: unknown }
      st_concavehull: {
        Args: {
          param_allow_holes?: boolean
          param_geom: unknown
          param_pctconvex: number
        }
        Returns: unknown
      }
      st_contains: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      st_containsproperly: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      st_coorddim: { Args: { geometry: unknown }; Returns: number }
      st_coveredby:
        | { Args: { geog1: unknown; geog2: unknown }; Returns: boolean }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_covers:
        | { Args: { geog1: unknown; geog2: unknown }; Returns: boolean }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_crosses: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_curvetoline: {
        Args: { flags?: number; geom: unknown; tol?: number; toltype?: number }
        Returns: unknown
      }
      st_delaunaytriangles: {
        Args: { flags?: number; g1: unknown; tolerance?: number }
        Returns: unknown
      }
      st_difference: {
        Args: { geom1: unknown; geom2: unknown; gridsize?: number }
        Returns: unknown
      }
      st_disjoint: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      st_distance:
        | {
            Args: { geog1: unknown; geog2: unknown; use_spheroid?: boolean }
            Returns: number
          }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: number }
      st_distancesphere:
        | { Args: { geom1: unknown; geom2: unknown }; Returns: number }
        | {
            Args: { geom1: unknown; geom2: unknown; radius: number }
            Returns: number
          }
      st_distancespheroid: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      st_dwithin: {
        Args: {
          geog1: unknown
          geog2: unknown
          tolerance: number
          use_spheroid?: boolean
        }
        Returns: boolean
      }
      st_equals: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_expand:
        | { Args: { box: unknown; dx: number; dy: number }; Returns: unknown }
        | {
            Args: { box: unknown; dx: number; dy: number; dz?: number }
            Returns: unknown
          }
        | {
            Args: {
              dm?: number
              dx: number
              dy: number
              dz?: number
              geom: unknown
            }
            Returns: unknown
          }
      st_force3d: { Args: { geom: unknown; zvalue?: number }; Returns: unknown }
      st_force3dm: {
        Args: { geom: unknown; mvalue?: number }
        Returns: unknown
      }
      st_force3dz: {
        Args: { geom: unknown; zvalue?: number }
        Returns: unknown
      }
      st_force4d: {
        Args: { geom: unknown; mvalue?: number; zvalue?: number }
        Returns: unknown
      }
      st_generatepoints:
        | { Args: { area: unknown; npoints: number }; Returns: unknown }
        | {
            Args: { area: unknown; npoints: number; seed: number }
            Returns: unknown
          }
      st_geogfromtext: { Args: { "": string }; Returns: unknown }
      st_geographyfromtext: { Args: { "": string }; Returns: unknown }
      st_geohash:
        | { Args: { geog: unknown; maxchars?: number }; Returns: string }
        | { Args: { geom: unknown; maxchars?: number }; Returns: string }
      st_geomcollfromtext: { Args: { "": string }; Returns: unknown }
      st_geometricmedian: {
        Args: {
          fail_if_not_converged?: boolean
          g: unknown
          max_iter?: number
          tolerance?: number
        }
        Returns: unknown
      }
      st_geometryfromtext: { Args: { "": string }; Returns: unknown }
      st_geomfromewkt: { Args: { "": string }; Returns: unknown }
      st_geomfromgeojson:
        | { Args: { "": Json }; Returns: unknown }
        | { Args: { "": Json }; Returns: unknown }
        | { Args: { "": string }; Returns: unknown }
      st_geomfromgml: { Args: { "": string }; Returns: unknown }
      st_geomfromkml: { Args: { "": string }; Returns: unknown }
      st_geomfrommarc21: { Args: { marc21xml: string }; Returns: unknown }
      st_geomfromtext: { Args: { "": string }; Returns: unknown }
      st_gmltosql: { Args: { "": string }; Returns: unknown }
      st_hasarc: { Args: { geometry: unknown }; Returns: boolean }
      st_hausdorffdistance: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      st_hexagon: {
        Args: { cell_i: number; cell_j: number; origin?: unknown; size: number }
        Returns: unknown
      }
      st_hexagongrid: {
        Args: { bounds: unknown; size: number }
        Returns: Record<string, unknown>[]
      }
      st_interpolatepoint: {
        Args: { line: unknown; point: unknown }
        Returns: number
      }
      st_intersection: {
        Args: { geom1: unknown; geom2: unknown; gridsize?: number }
        Returns: unknown
      }
      st_intersects:
        | { Args: { geog1: unknown; geog2: unknown }; Returns: boolean }
        | { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_isvaliddetail: {
        Args: { flags?: number; geom: unknown }
        Returns: Database["public"]["CompositeTypes"]["valid_detail"]
        SetofOptions: {
          from: "*"
          to: "valid_detail"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      st_length:
        | { Args: { geog: unknown; use_spheroid?: boolean }; Returns: number }
        | { Args: { "": string }; Returns: number }
      st_letters: { Args: { font?: Json; letters: string }; Returns: unknown }
      st_linecrossingdirection: {
        Args: { line1: unknown; line2: unknown }
        Returns: number
      }
      st_linefromencodedpolyline: {
        Args: { nprecision?: number; txtin: string }
        Returns: unknown
      }
      st_linefromtext: { Args: { "": string }; Returns: unknown }
      st_linelocatepoint: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      st_linetocurve: { Args: { geometry: unknown }; Returns: unknown }
      st_locatealong: {
        Args: { geometry: unknown; leftrightoffset?: number; measure: number }
        Returns: unknown
      }
      st_locatebetween: {
        Args: {
          frommeasure: number
          geometry: unknown
          leftrightoffset?: number
          tomeasure: number
        }
        Returns: unknown
      }
      st_locatebetweenelevations: {
        Args: { fromelevation: number; geometry: unknown; toelevation: number }
        Returns: unknown
      }
      st_longestline: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_makebox2d: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_makeline: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_makevalid: {
        Args: { geom: unknown; params: string }
        Returns: unknown
      }
      st_maxdistance: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: number
      }
      st_minimumboundingcircle: {
        Args: { inputgeom: unknown; segs_per_quarter?: number }
        Returns: unknown
      }
      st_mlinefromtext: { Args: { "": string }; Returns: unknown }
      st_mpointfromtext: { Args: { "": string }; Returns: unknown }
      st_mpolyfromtext: { Args: { "": string }; Returns: unknown }
      st_multilinestringfromtext: { Args: { "": string }; Returns: unknown }
      st_multipointfromtext: { Args: { "": string }; Returns: unknown }
      st_multipolygonfromtext: { Args: { "": string }; Returns: unknown }
      st_node: { Args: { g: unknown }; Returns: unknown }
      st_normalize: { Args: { geom: unknown }; Returns: unknown }
      st_offsetcurve: {
        Args: { distance: number; line: unknown; params?: string }
        Returns: unknown
      }
      st_orderingequals: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      st_overlaps: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: boolean
      }
      st_perimeter: {
        Args: { geog: unknown; use_spheroid?: boolean }
        Returns: number
      }
      st_pointfromtext: { Args: { "": string }; Returns: unknown }
      st_pointm: {
        Args: {
          mcoordinate: number
          srid?: number
          xcoordinate: number
          ycoordinate: number
        }
        Returns: unknown
      }
      st_pointz: {
        Args: {
          srid?: number
          xcoordinate: number
          ycoordinate: number
          zcoordinate: number
        }
        Returns: unknown
      }
      st_pointzm: {
        Args: {
          mcoordinate: number
          srid?: number
          xcoordinate: number
          ycoordinate: number
          zcoordinate: number
        }
        Returns: unknown
      }
      st_polyfromtext: { Args: { "": string }; Returns: unknown }
      st_polygonfromtext: { Args: { "": string }; Returns: unknown }
      st_project: {
        Args: { azimuth: number; distance: number; geog: unknown }
        Returns: unknown
      }
      st_quantizecoordinates: {
        Args: {
          g: unknown
          prec_m?: number
          prec_x: number
          prec_y?: number
          prec_z?: number
        }
        Returns: unknown
      }
      st_reduceprecision: {
        Args: { geom: unknown; gridsize: number }
        Returns: unknown
      }
      st_relate: { Args: { geom1: unknown; geom2: unknown }; Returns: string }
      st_removerepeatedpoints: {
        Args: { geom: unknown; tolerance?: number }
        Returns: unknown
      }
      st_segmentize: {
        Args: { geog: unknown; max_segment_length: number }
        Returns: unknown
      }
      st_setsrid:
        | { Args: { geog: unknown; srid: number }; Returns: unknown }
        | { Args: { geom: unknown; srid: number }; Returns: unknown }
      st_sharedpaths: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_shortestline: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_simplifypolygonhull: {
        Args: { geom: unknown; is_outer?: boolean; vertex_fraction: number }
        Returns: unknown
      }
      st_split: { Args: { geom1: unknown; geom2: unknown }; Returns: unknown }
      st_square: {
        Args: { cell_i: number; cell_j: number; origin?: unknown; size: number }
        Returns: unknown
      }
      st_squaregrid: {
        Args: { bounds: unknown; size: number }
        Returns: Record<string, unknown>[]
      }
      st_srid:
        | { Args: { geog: unknown }; Returns: number }
        | { Args: { geom: unknown }; Returns: number }
      st_subdivide: {
        Args: { geom: unknown; gridsize?: number; maxvertices?: number }
        Returns: unknown[]
      }
      st_swapordinates: {
        Args: { geom: unknown; ords: unknown }
        Returns: unknown
      }
      st_symdifference: {
        Args: { geom1: unknown; geom2: unknown; gridsize?: number }
        Returns: unknown
      }
      st_symmetricdifference: {
        Args: { geom1: unknown; geom2: unknown }
        Returns: unknown
      }
      st_tileenvelope: {
        Args: {
          bounds?: unknown
          margin?: number
          x: number
          y: number
          zoom: number
        }
        Returns: unknown
      }
      st_touches: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_transform:
        | {
            Args: { from_proj: string; geom: unknown; to_proj: string }
            Returns: unknown
          }
        | {
            Args: { from_proj: string; geom: unknown; to_srid: number }
            Returns: unknown
          }
        | { Args: { geom: unknown; to_proj: string }; Returns: unknown }
      st_triangulatepolygon: { Args: { g1: unknown }; Returns: unknown }
      st_union:
        | { Args: { geom1: unknown; geom2: unknown }; Returns: unknown }
        | {
            Args: { geom1: unknown; geom2: unknown; gridsize: number }
            Returns: unknown
          }
      st_voronoilines: {
        Args: { extend_to?: unknown; g1: unknown; tolerance?: number }
        Returns: unknown
      }
      st_voronoipolygons: {
        Args: { extend_to?: unknown; g1: unknown; tolerance?: number }
        Returns: unknown
      }
      st_within: { Args: { geom1: unknown; geom2: unknown }; Returns: boolean }
      st_wkbtosql: { Args: { wkb: string }; Returns: unknown }
      st_wkttosql: { Args: { "": string }; Returns: unknown }
      st_wrapx: {
        Args: { geom: unknown; move: number; wrap: number }
        Returns: unknown
      }
      staff_day_schedule: {
        Args: {
          p_date?: string
          p_include_canceled?: boolean
          p_location_id?: string
          p_staff_id?: string
        }
        Returns: Json
      }
      staff_is_on_schedule: {
        Args: {
          p_company_id: string
          p_end: string
          p_location_id?: string
          p_staff_id: string
          p_start: string
        }
        Returns: boolean
      }
      staff_reschedule_appointment: {
        Args: { p_appointment_id: string; p_start: string }
        Returns: Json
      }
      staff_update_appointment: {
        Args: {
          p_appointment_id: string
          p_client_email?: string
          p_client_id?: string
          p_location_id?: string
          p_notes?: string
          p_segments: Json
          p_staff_image_path?: string
          p_staff_notes?: string
          p_start: string
        }
        Returns: Json
      }
      unlockrows: { Args: { "": string }; Returns: number }
      update_location: {
        Args: {
          p_city?: string
          p_country?: string
          p_email?: string
          p_image_url?: string
          p_is_active?: boolean
          p_is_listed?: boolean
          p_lat?: number
          p_location_id: string
          p_lon?: number
          p_name?: string
          p_postal_code?: string
          p_slug?: string
          p_state?: string
          p_street?: string
          p_timezone?: string
        }
        Returns: Json
      }
      updategeometrysrid: {
        Args: {
          catalogn_name: string
          column_name: string
          new_srid_in: number
          schema_name: string
          table_name: string
        }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      geometry_dump: {
        path: number[] | null
        geom: unknown
      }
      valid_detail: {
        valid: boolean | null
        reason: string | null
        location: unknown
      }
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {},
  },
} as const
