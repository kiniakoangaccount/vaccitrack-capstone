drop policy if exists "Staff can read appointments" on public.appointments;
drop policy if exists "Assigned BHW can view appointments" on public.appointments;
drop policy if exists "Assigned Staff can read appointments" on public.appointments;
create policy "Assigned Staff can read appointments"
  on public.appointments for select to authenticated
  using (
    assigned_to = auth.uid()
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'staff')
  );

drop policy if exists "Users can read own animal appointments" on public.appointments;
create policy "Users can read own animal appointments"
  on public.appointments for select to authenticated
  using (
    exists (
      select 1 from public.animals
      where animals.id = appointments.animal_id
        and animals.user_id = auth.uid()
    )
    and exists (select 1 from public.profiles where id = auth.uid() and role = 'client')
  );
