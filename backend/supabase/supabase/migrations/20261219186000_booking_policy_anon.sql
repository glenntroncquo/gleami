-- Public booking can read the payment rule that applies to a visit.
grant execute on function public.evaluate_booking_payment(uuid, uuid, uuid, numeric) to anon;
